const canvas = document.querySelector('#ocean');
const ctx = canvas.getContext('2d', { alpha: false });
const $ = (selector) => document.querySelector(selector);

const ui = {
  intro: $('#introScreen'), end: $('#endScreen'), hud: $('#gameHud'), timer: $('#timer'),
  score: $('#score'), lives: $('#lives'), start: $('#startButton'), again: $('#playAgainButton'),
  cameraButton: $('#cameraButton'), cameraButtonText: $('#cameraButtonText'), cameraStatus: $('#cameraStatus'),
  cameraVideo: $('#cameraVideo'), cameraPreview: $('#cameraPreview'), cameraPill: $('#cameraPill'),
  cameraPillText: $('#cameraPillText'), previewLabel: $('#previewLabel'), trackingMark: $('#trackingMark'),
  debugToggle: $('#debugToggle'), debugPanel: $('#debugPanel'), debugClose: $('#debugClose'),
  debugReport: $('#debugReport'), copyDebug: $('#copyDebugButton'),
  controlHint: $('#controlHint'), sound: $('#soundToggle'), toast: $('#toast'), finalScore: $('#finalScore'),
  plasticCaught: $('#plasticCaught'), fishFreed: $('#fishFreed'), bestScore: $('#bestScore'),
  endEyebrow: $('#endEyebrow'), endNote: $('#endNote'), endStamp: $('#endStamp'),
};

const COLORS = {
  deep: '#07304d', aqua: '#24c4b5', light: '#c8ff78', cream: '#fff9e8',
  coral: '#ff8a70', fish: ['#ff9b79', '#f5d977', '#80e4d0', '#c6a6ff', '#ffafbe'],
};
const PLASTICS = [
  { kind: 'ring', label: 'A six-pack ring', points: 45, color: '#b8e47c', weight: 0.17 },
  { kind: 'bag', label: 'A runaway bag', points: 30, color: '#f5b7a1', weight: 0.27 },
  { kind: 'can', label: 'A bright blue can', points: 20, color: '#77d9e7', weight: 0.27 },
  { kind: 'bottle', label: 'A plastic bottle', points: 15, color: '#77bdf4', weight: 0.24 },
  { kind: 'net', label: 'A lost fishing net', points: 70, color: '#dfa8ff', weight: 0.05 },
];
const FISH_BEHAVIORS = ['cruiser', 'curious', 'curious', 'wanderer'];
// Every collectible is a face cut from a photo. The plastic types survive only as
// point values, so each type picks from its own set of faces.
const FACE_SETS = { ring: [7, 8, 11, 15], bag: [5, 6, 14, 15], can: [3, 4, 13, 15], bottle: [1, 2, 12, 15], net: [9, 10, 15] };
// Stickers carry a baked drop shadow, so they are drawn a little larger to keep the head
// the same size on screen as the unshadowed art was.
const STICKER_PAD = 1.125;
const FACE_IMAGES = {};
for (let faceIndex = 1; faceIndex <= 15; faceIndex++) {
  const faceImage = new Image();
  faceImage.decoding = 'async';
  faceImage.src = `face-${faceIndex}.png`;
  FACE_IMAGES[faceIndex] = faceImage;
}
const CAPTAIN_IMAGE = new Image();
CAPTAIN_IMAGE.decoding = 'async';
CAPTAIN_IMAGE.src = 'captain.png';
const TAG_WIDTHS = new Map();
function pickFace(kind) {
  const set = FACE_SETS[kind] || FACE_SETS.bottle;
  return set[Math.floor(Math.random() * set.length)];
}
const GAME_LENGTH = 60_000;
const TAU = Math.PI * 2;
const lowPowerDevice = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory && navigator.deviceMemory <= 4);

let width = 0, height = 0, dpr = 1, surfaceY = 166, boatX = 0, hookY = 0, rodBase = 0;
let mode = 'intro', lastFrame = 0, elapsed = 0, score = 0, lives = 3, plasticCount = 0, fishCount = 0;
let startTime = 0, lastSpawn = 0, spawnIn = .7, bob = 0, toastTimer = 0, shake = 0, soundOn = false;
let hookDepthTarget = 0, lastHandDetectedAt = 0, lastHandDiagnosticAt = 0;
let dragTargetX = null, dragTargetDepth = null, dragPointerId = null;
let entities = [], particles = [], scorePopups = [], caughtItems = [], ambientBubbles = [];
let mediaStream = null, handWorker = null, trackerLoading = false, cameraReady = false;
let trackerDelegate = 'pending';
let handActive = false, handCenterX = .5, handCenterY = .5, handTargetX = .5, handTargetY = .5;
let handFramePending = false, lastVisionTick = 0, lastTimestamp = -1, previousPalm = null;
let filteredPalmX = null, filteredPalmY = null;
let trackerInputSize = 384, trackerMaxInputSize = 384, inferenceAverageMs = 0, lastQualityChangeAt = 0, fastInferenceSince = 0;
let whaleSpawnAt = 0;
let activeKeys = new Set(), audioContext = null, audioMaster = null, ambientNoiseBuffer = null, ambientSources = [], ambientBubbleTimer = 0, bestScore = Number(localStorage.getItem('wtf-best') || 0);
const debugEvents = [];
const handStats = { inferences: 0, detections: 0, misses: 0 };
let cameraState = 'idle', cameraPermissionState = 'unknown', cameraError = null;
let handSearchStartedAt = 0, lastTrackingHeartbeatAt = 0, lastHandErrorLogAt = 0;
let lastInferenceMs = null, lastHandConfidence = null, lastHandLossLogAt = 0, lastHookSfxAt = 0, lastFishSfxAt = 0;
const CATCH_FLIGHT_MS = 900;

// CSS owns the canvas box (inset 0, 100% by 100%). The backing store follows that box, so
// the bitmap and the box can never disagree and nothing is ever drawn at a stale scale.
// A change is applied at the top of the frame that redraws it: the whole bitmap is cleared
// and refilled first, so no pixel from the previous size can survive.
let resizePending = false;
function scheduleResize() { resizePending = true; }
function resize() {
  const nextWidth = Math.max(1, Math.round(canvas.clientWidth || window.innerWidth));
  const nextHeight = Math.max(1, Math.round(canvas.clientHeight || window.innerHeight));
  const nextDpr = Math.min(window.devicePixelRatio || 1, lowPowerDevice ? 1.12 : 1.35);
  if (nextWidth === width && nextHeight === height && nextDpr === dpr) return false;
  width = nextWidth;
  height = nextHeight;
  dpr = nextDpr;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#073754';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  surfaceY = clamp(height * (height < 600 ? .23 : .235), 126, 190);
  const topbar = document.querySelector('.topbar');
  if (topbar) headerBottom = Math.max(0, topbar.getBoundingClientRect().bottom);
  rodBase = surfaceY - 18;
  boatX = clamp(boatX || width * .51, 62, width - 62);
  hookDepthTarget = hookDepthTarget || middleFishingDepth();
  hookY = hookY || hookDepthTarget;
  seedBubbles();
  return true;
}

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function random(min, max) { return min + Math.random() * (max - min); }
function fishingDepth() {
  return Math.min(height - 96, surfaceY + 52);
}
function deepFishingDepth() {
  return Math.max(fishingDepth() + 90, height - 48);
}
function middleFishingDepth() { return (fishingDepth() + deepFishingDepth()) * .5; }
function roundedRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}

function seedBubbles() {
  ambientBubbles = Array.from({ length: Math.round(clamp(width / (lowPowerDevice ? 42 : 30), 14, 42)) }, () => ({
    x: Math.random() * width, y: random(surfaceY + 15, height + 40), r: random(1.4, 4.5),
    speed: random(9, 22), drift: random(-8, 8), phase: random(0, TAU), alpha: random(.13, .45),
  }));
}

function drawBackground(t, dt) {
  const sky = ctx.createLinearGradient(0, 0, 0, surfaceY + 40);
  sky.addColorStop(0, '#082944'); sky.addColorStop(.57, '#0b4561'); sky.addColorStop(1, '#137c80');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width * .77, surfaceY - 24, 3, width * .77, surfaceY - 24, Math.max(width, height) * .61);
  glow.addColorStop(0, 'rgba(250, 193, 127, .19)'); glow.addColorStop(.55, 'rgba(120, 217, 199, .055)'); glow.addColorStop(1, 'rgba(120, 217, 199, 0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, width, surfaceY + 5);

  const sunR = Math.min(37, width * .047);
  const sx = width * .78, sy = surfaceY - 18;
  ctx.fillStyle = 'rgba(255, 222, 167, .10)'; ctx.beginPath(); ctx.arc(sx, sy, sunR + 15, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255, 228, 183, .75)'; ctx.beginPath(); ctx.arc(sx, sy, sunR, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255, 244, 214, .34)'; ctx.beginPath(); ctx.arc(sx - sunR * .23, sy - sunR * .28, sunR * .68, Math.PI, TAU); ctx.fill();

  const water = ctx.createLinearGradient(0, surfaceY, 0, height);
  water.addColorStop(0, '#208f89'); water.addColorStop(.36, '#087582'); water.addColorStop(1, '#062c4b');
  ctx.fillStyle = water; ctx.fillRect(0, surfaceY, width, height - surfaceY);

  // Wide, translucent caustic rays keep the underwater scene atmospheric without a shader.
  ctx.save(); ctx.beginPath(); ctx.rect(0, surfaceY + 4, width, height - surfaceY); ctx.clip();
  const rayTop = surfaceY + 5;
  for (let i = 0; i < (lowPowerDevice ? 3 : 5); i++) {
    const drift = Math.sin(t * .00016 + i * 1.6) * 30;
    const start = width * (.07 + i * .205) + drift;
    const end = start + Math.sin(i * 2.2) * width * .04;
    const ray = ctx.createLinearGradient(start, rayTop, end + 170, height);
    ray.addColorStop(0, 'rgba(169, 241, 205, .11)'); ray.addColorStop(.55, 'rgba(125, 221, 203, .034)'); ray.addColorStop(1, 'rgba(103, 206, 195, 0)');
    ctx.fillStyle = ray; ctx.beginPath(); ctx.moveTo(start - 7, rayTop); ctx.lineTo(start + 10, rayTop); ctx.lineTo(end + 115, height); ctx.lineTo(end - 75, height); ctx.closePath(); ctx.fill();
  }
  ctx.restore();

  const laneHeight = Math.min(85, Math.max(40, (height - surfaceY) * .09));
  for (const laneY of [fishingDepth(), middleFishingDepth(), deepFishingDepth()]) {
    const laneLight = ctx.createLinearGradient(0, laneY - laneHeight, 0, laneY + laneHeight);
    laneLight.addColorStop(0, 'rgba(183, 251, 215, 0)');
    laneLight.addColorStop(.5, 'rgba(183, 251, 215, .04)');
    laneLight.addColorStop(1, 'rgba(183, 251, 215, 0)');
    ctx.fillStyle = laneLight; ctx.fillRect(0, laneY - laneHeight, width, laneHeight * 2);
  }

  const bandY = surfaceY + 20;
  ctx.fillStyle = 'rgba(146, 232, 205, .035)'; ctx.fillRect(0, bandY + 48, width, 20);
  for (let i = 0; i < 4; i++) {
    const waveY = surfaceY - 4 + i * 3.5;
    const amplitude = 1.4 + i * .62;
    const phase = t * (.00105 - i * .00012) + i * 1.7;
    ctx.beginPath(); ctx.moveTo(0, waveY);
    for (let x = 0; x <= width + 18; x += lowPowerDevice ? 21 : 12) {
      const y = waveY + Math.sin(x * (.011 + i * .001) + phase) * amplitude
        + Math.sin(x * .026 - phase * 1.28) * amplitude * .23;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = i === 0 ? 'rgba(232, 255, 229, .72)' : `rgba(190, 245, 220, ${.27 - i * .045})`;
    ctx.lineWidth = i === 0 ? 1.7 : 1.05; ctx.stroke();
  }
  // Broken foam catches the light along moving crests.
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < Math.ceil(width / (lowPowerDevice ? 145 : 84)); i++) {
    const x = ((i * 91 + t * (.018 + (i % 3) * .004)) % (width + 44)) - 22;
    const y = surfaceY + Math.sin(x * .014 + t * .0011) * 3.4;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 5, y - 1.6, x + 11 + (i % 4) * 2, y + .3);
    ctx.strokeStyle = `rgba(225, 255, 236, ${.19 + (i % 3) * .055})`; ctx.lineWidth = 1.2; ctx.stroke();
  }
  // Shifting sun glitter sits just beneath the horizon.
  for (let i = 0; i < (lowPowerDevice ? 8 : 18); i++) {
    const x = width * .78 + Math.sin(t * .0007 + i * 1.63) * (17 + (i % 5) * 7);
    const y = surfaceY + 13 + (i % 9) * 17 + Math.sin(t * .0012 + i) * 3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 5 + (i % 4) * 3, y + .5);
    ctx.strokeStyle = `rgba(255, 225, 171, ${.1 + (i % 3) * .035})`; ctx.lineWidth = 1.2; ctx.stroke();
  }
  ctx.restore();

  for (const b of ambientBubbles) {
    b.y -= b.speed * dt; b.x += Math.sin(t * .0007 + b.phase) * b.drift * dt;
    if (b.y < surfaceY - 9) { b.y = height + random(5, 90); b.x = Math.random() * width; }
    if (b.y < surfaceY + 7 || b.y > height + 5) continue;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.strokeStyle = `rgba(188, 250, 224, ${b.alpha})`; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = `rgba(211, 255, 234, ${b.alpha * .23})`; ctx.beginPath(); ctx.arc(b.x - b.r * .26, b.y - b.r * .28, Math.max(.45, b.r * .2), 0, TAU); ctx.fill();
  }
  drawSeafloor(t);
}

function drawSeafloor(t) {
  const groundY = height + 15;
  const terrain = ctx.createLinearGradient(0, height - 67, 0, height);
  terrain.addColorStop(0, 'rgba(4, 45, 64, 0)'); terrain.addColorStop(.65, 'rgba(3, 35, 57, .6)'); terrain.addColorStop(1, 'rgba(4, 26, 48, .92)');
  ctx.fillStyle = terrain; ctx.fillRect(0, height - 90, width, 90);
  ctx.fillStyle = 'rgba(6, 46, 65, .44)';
  ctx.beginPath(); ctx.moveTo(0, groundY - 12);
  for (let x = 0; x <= width + 20; x += 20) ctx.lineTo(x, height - 17 + Math.sin(x * .017 + Math.cos(x * .006)) * 9);
  ctx.lineTo(width, height); ctx.lineTo(0, height); ctx.fill();

  const plants = Math.ceil(width / 120) + 1;
  for (let i = 0; i < plants; i++) {
    const base = ((i * 137.17 + 31) % (width + 56)) - 28;
    const ground = height + 2 - ((i * 23) % 18);
    const sway = Math.sin(t * .001 + i * 2.3) * 6;
    const stems = i % 3 === 0 ? 4 : 3;
    for (let j = 0; j < stems; j++) {
      const h = 19 + ((i * 19 + j * 13) % 33);
      const x = base + j * 7 - stems * 3.4;
      ctx.beginPath(); ctx.moveTo(x, ground);
      ctx.quadraticCurveTo(x + sway + j * 2, ground - h * .55, x + sway * .65 + j * 1.5, ground - h);
      ctx.strokeStyle = i % 2 ? 'rgba(49, 140, 123, .54)' : 'rgba(45, 136, 141, .47)';
      ctx.lineWidth = j === 1 ? 2.5 : 1.8; ctx.lineCap = 'round'; ctx.stroke();
    }
    if (i % 4 === 1) {
      ctx.beginPath(); ctx.ellipse(base + 11, ground - 14, 8, 4, -.24, 0, TAU);
      ctx.fillStyle = 'rgba(255, 138, 112, .45)'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(base + 18, ground - 10, 7, 3, .4, 0, TAU);
      ctx.fillStyle = 'rgba(224, 161, 125, .42)'; ctx.fill();
    }
  }
}

// Two little celebrations, both drawn entirely inside the figure's own transform so neither
// can reach the hull, the line, the hook, the hitboxes or a catch in flight. A short hop now
// and then after a good catch, and a dance the first time the score reaches a hundred.
const HOP_MS = 460, DANCE_MS = 1900, DANCE_BEAT_MS = 360;
const HOP_CHANCE = 1 / 7;
let celebrateKind = null, celebrateStart = -1e9, danceDone = false, headerBottom = 40;

function poseTrack(el, keys) {
  if (el <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (el <= keys[i][0]) {
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
      const p = (el - t0) / Math.max(1, t1 - t0);
      return v0 + (v1 - v0) * (p * p * (3 - 2 * p));
    }
  }
  return keys[keys.length - 1][1];
}

// Both poses are zero at their first and last frame, so an animation always ends exactly on
// the idle pose, and every value is clamped so a limb can never overshoot.
function celebrationPose(now) {
  const el = now - celebrateStart;
  if (!celebrateKind || el < 0) return null;
  if (celebrateKind === 'hop') {
    if (el > HOP_MS) { celebrateKind = null; return null; }
    // A quick hop and back down. The lift is capped at 15px so his waist stays behind the
    // hull: any higher and the hull stops cutting him and he reads as a floating torso.
    const jump = clamp(poseTrack(el, [[0, 0], [70, 4], [180, -15], [300, -12], [400, 0], [460, 0]]), -15, 4);
    const sy = poseTrack(el, [[0, 1], [70, .94], [180, 1.06], [300, 1.02], [400, 1], [430, .96], [460, 1]]);
    const arm = clamp(poseTrack(el, [[0, 0], [70, -3], [180, 14], [300, 11], [400, 3], [460, 0]]), -6, 16);
    return { jump, sx: 2 - sy, sy, rot: 0, armL: arm, armR: arm };
  }
  if (el > DANCE_MS) { celebrateKind = null; return null; }
  // Three beats of a shuffle, eased in and faded out over the last 450ms.
  const k = clamp(el / 140, 0, 1) * clamp(1 - (el - 1450) / 450, 0, 1);
  const beat = (el - 120) / DANCE_BEAT_MS;
  const wave = Math.sin(beat * Math.PI * 2), bounce = Math.abs(Math.sin(beat * Math.PI));
  return {
    jump: clamp(-8 * bounce * k, -8, 0),
    sx: 1 + .035 * (1 - bounce) * k, sy: 1 - .035 * (1 - bounce) * k,
    rot: clamp(.13 * wave * k, -.13, .13),
    armL: clamp(32 * Math.max(0, wave) * k, 0, 32),
    armR: clamp(32 * Math.max(0, -wave) * k, 0, 32),
  };
}

function applyCelebrationPose(pose) {
  // The squash and the sway pivot at the waist, so the hull keeps cutting him where it did.
  ctx.translate(0, pose.jump);
  ctx.translate(0, 6); ctx.scale(pose.sx, pose.sy); ctx.rotate(pose.rot); ctx.translate(0, -6);
}

function celebrating(now) {
  if (!celebrateKind) return false;
  return now - celebrateStart <= (celebrateKind === 'hop' ? HOP_MS : DANCE_MS);
}

// A hop is rolled for on a good catch: about one in seven. A roll that comes up while another
// celebration is running, during the first seconds of a run or with another catch still in
// flight is skipped, never queued.
function maybeHop(now) {
  if (celebrating(now)) return;
  if (now - startTime < 4000) return;
  if (caughtItems.length > 1) return;
  if (Math.random() > HOP_CHANCE) return;
  celebrateKind = 'hop'; celebrateStart = now;
}

// The dance is a once-a-run reward for reaching a hundred.
function maybeDance(now) {
  if (danceDone || score < 100) return;
  danceDone = true;
  celebrateKind = 'dance'; celebrateStart = now;
}

function drawBoat(t, dt) {
  const waterline = surfaceY - 16;
  bob = Math.sin(t * .00165) * 2.2;
  const x = boatX, y = waterline + bob;
  // On a short screen there is less room between the top bar and the water, so the whole
  // fisherman is scaled to fit that space instead of disappearing under the header.
  const figureScale = clamp((y - 88) / 86, .55, 1);
  const targetSpeed = handActive ? 0 : (activeKeys.has('ArrowLeft') || activeKeys.has('a') || activeKeys.has('A') ? -1 : 0) + (activeKeys.has('ArrowRight') || activeKeys.has('d') || activeKeys.has('D') ? 1 : 0);
  boatX = clamp(boatX + targetSpeed * 360 * dt, 50, width - 50);

  // A soft wake makes the little hull feel anchored to the moving sea surface.
  ctx.fillStyle = 'rgba(205, 255, 230, .13)'; ctx.beginPath(); ctx.ellipse(x, waterline + 5, 73, 4 + Math.sin(t * .002) * 1, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(134, 239, 216, .28)'; ctx.beginPath(); ctx.ellipse(x, waterline + 6, 40, 2, 0, 0, TAU); ctx.fill();

  // The fisherman sits in the hull. His torso is drawn first and the hull is drawn over his
  // waist, so he reads as sitting in the boat rather than floating above it.
  ctx.save(); ctx.translate(x, y);
  const pose = celebrationPose(t);
  if (pose) {
    // Keep the hop from carrying his antenna into the top bar on a short screen.
    const room = clamp(((y - 88 * figureScale) - headerBottom - 4) / figureScale, 0, 15);
    pose.jump = Math.max(pose.jump, -room);
  }
  ctx.save(); ctx.scale(figureScale, figureScale);
  if (pose) applyCelebrationPose(pose);
  const torsoTop = -42, torsoWaist = 8;
  ctx.beginPath();
  ctx.moveTo(-20, torsoTop);
  ctx.quadraticCurveTo(0, torsoTop - 8, 20, torsoTop);
  ctx.quadraticCurveTo(25, torsoTop + 22, 23, torsoWaist);
  ctx.lineTo(-23, torsoWaist);
  ctx.quadraticCurveTo(-25, torsoTop + 22, -20, torsoTop);
  ctx.closePath();
  ctx.fillStyle = '#f4efdd'; ctx.fill();
  ctx.save(); ctx.clip();
  // A striped fisherman's jumper, in the same flat vector language as the boat.
  ctx.fillStyle = '#1d4f66';
  for (let stripe = 0; stripe < 4; stripe++) ctx.fillRect(-27, torsoTop + 13 + stripe * 12, 54, 5.5);
  ctx.restore();
  ctx.strokeStyle = 'rgba(9, 46, 62, .16)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();

  // Captain Buoy: a friendly two-eye bot riding a bright little cleanup skiff.
  ctx.shadowColor = 'rgba(0, 27, 44, .23)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
  ctx.beginPath(); ctx.moveTo(-52, -8); ctx.quadraticCurveTo(-47, 9, -27, 11); ctx.lineTo(31, 11); ctx.quadraticCurveTo(47, 8, 54, -7); ctx.closePath();
  ctx.fillStyle = '#ff9c68'; ctx.fill(); ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.beginPath(); ctx.moveTo(-47, 0); ctx.quadraticCurveTo(-19, 7, 50, -1); ctx.lineTo(43, 8); ctx.quadraticCurveTo(29, 15, -29, 10); ctx.closePath();
  ctx.fillStyle = '#ffcc76'; ctx.fill();
  ctx.strokeStyle = 'rgba(255, 244, 210, .9)'; ctx.lineWidth = 1.4;
  for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.ellipse(-30 + k * 18, -1, 3.2, 1.5, .2, 0, TAU); ctx.stroke(); }
  ctx.save(); ctx.scale(figureScale, figureScale);
  if (pose) applyCelebrationPose(pose);
  // Arms come over the gunwale and rest on it. The right one stops well short of the point
  // where the line leaves the boat, so nothing sits on top of the line. A celebration raises
  // a hand by moving its end point, and the lift is clamped by the pose.
  ctx.lineCap = 'round';
  for (const [sign, lift] of [[-1, pose ? pose.armL : 0], [1, pose ? pose.armR : 0]]) {
    const shoulderX = 18 * sign, elbowX = 28 * sign, handX = 26 * sign;
    const elbowY = -26 - lift * .55, handY = -11 - lift;
    ctx.strokeStyle = 'rgba(9, 46, 62, .16)'; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(shoulderX, -38); ctx.quadraticCurveTo(elbowX, elbowY, handX, handY); ctx.stroke();
    ctx.strokeStyle = '#f4efdd'; ctx.lineWidth = 9.5;
    ctx.beginPath(); ctx.moveTo(shoulderX, -38); ctx.quadraticCurveTo(elbowX, elbowY, handX, handY); ctx.stroke();
    ctx.fillStyle = '#e8dfc4';
    ctx.beginPath(); ctx.arc(handX, handY + 1, 4.6, 0, TAU); ctx.fill();
  }
  // A collar closes the neck between the jumper and the sticker face.
  roundedRect(-11, -44, 22, 8, 4); ctx.fillStyle = '#1d4f66'; ctx.fill();

  // Antenna + head
  ctx.beginPath(); ctx.moveTo(0, -80); ctx.lineTo(0, -83); ctx.strokeStyle = '#e6f4d4'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -85, 3.4, 0, TAU); ctx.fillStyle = '#c8ff78'; ctx.shadowColor = 'rgba(200,255,120,.4)'; ctx.shadowBlur = 8; ctx.fill(); ctx.shadowBlur = 0;
  // The captain wears the same sticker face as the collectibles.
  if (CAPTAIN_IMAGE.complete && CAPTAIN_IMAGE.naturalWidth) {
    const captainHeight = 40, captainWidth = captainHeight * (CAPTAIN_IMAGE.naturalWidth / CAPTAIN_IMAGE.naturalHeight);
    ctx.drawImage(CAPTAIN_IMAGE, -captainWidth / 2, -40 - captainHeight, captainWidth, captainHeight);
  } else {
    roundedRect(-15, -80, 30, 40, 9); ctx.fillStyle = '#e9f2dc'; ctx.fill();
    roundedRect(-11, -76, 22, 22, 6); ctx.fillStyle = '#103f58'; ctx.fill();
    ctx.fillStyle = '#d5ff8e';
    ctx.beginPath(); ctx.ellipse(-5.5, -68, 2.1, 3.1, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(5.5, -68, 2.1, 3.1, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#d5ff8e'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(0, -66, 3.4, .25, Math.PI - .25); ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  rodBase = y + 9;
}

function drawHook(t, dt) {
  const targetDepth = clamp(hookDepthTarget || middleFishingDepth(), fishingDepth(), deepFishingDepth());
  hookY += (targetDepth - hookY) * (1 - Math.exp(-dt * 17));
  const depthProgress = clamp((hookY - fishingDepth()) / Math.max(1, deepFishingDepth() - fishingDepth()), 0, 1);
  const baseX = boatX + 2, startY = rodBase - 7;

  const string = ctx.createLinearGradient(baseX, startY, boatX + Math.sin(t * .001) * 4, hookY - 4);
  string.addColorStop(0, 'rgba(244, 251, 226, .82)'); string.addColorStop(1, 'rgba(208, 236, 201, .67)');
  ctx.beginPath(); ctx.moveTo(baseX, startY);
  const curve = Math.sin(t * .0008 + boatX * .01) * 3.5;
  ctx.quadraticCurveTo(baseX + curve, (startY + hookY) * .51, boatX + curve * .75, hookY - 5);
  ctx.strokeStyle = 'rgba(4, 35, 48, .25)'; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(baseX, startY);
  ctx.quadraticCurveTo(baseX + curve, (startY + hookY) * .51, boatX + curve * .75, hookY - 5);
  ctx.strokeStyle = string; ctx.lineWidth = 1.55; ctx.stroke();

  // A single, soft ring of light makes the depth of the hook easy to read.
  ctx.beginPath(); ctx.ellipse(boatX + curve * .75, hookY - 3, 13, 5, 0, 0, TAU);
  ctx.strokeStyle = `rgba(204, 255, 154, ${.42 + depthProgress * .34})`; ctx.lineWidth = 1.25; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(boatX + curve * .75, hookY - 5);
  ctx.bezierCurveTo(boatX + 4 + curve * .75, hookY - 1, boatX + 12 + curve * .75, hookY + 2, boatX + 11 + curve * .75, hookY + 9);
  ctx.quadraticCurveTo(boatX + 8 + curve * .75, hookY + 16, boatX + curve * .75, hookY + 12);
  ctx.strokeStyle = '#ecf5d7'; ctx.lineWidth = 2.8; ctx.lineCap = 'round'; ctx.stroke();
  ctx.fillStyle = '#d8ff9c'; ctx.beginPath(); ctx.arc(boatX + curve * .75, hookY - 5, 2.7, 0, TAU); ctx.fill();
}

function weightedPlastic() {
  let r = Math.random();
  for (const item of PLASTICS) { r -= item.weight; if (r <= 0) return item; }
  return PLASTICS[0];
}

function spawnEntity() {
  const plastic = Math.random() > .32;
  const shark = !plastic && Math.random() < .12;
  const item = plastic ? weightedPlastic() : null;
  const radius = shark ? random(43, 50) : item?.kind === 'net' ? 34 : item?.kind === 'bag' ? 31 : item?.kind === 'ring' ? 29 : item ? 28 : random(31, 37);
  const direction = Math.random() > .5 ? 1 : -1;
  const startX = direction > 0 ? -60 : width + 60;
  const depthSpread = Math.min(24, Math.max(14, (height - surfaceY) * .028));
  const depthLanes = [fishingDepth(), fishingDepth() + (middleFishingDepth() - fishingDepth()) * .5, middleFishingDepth() + (deepFishingDepth() - middleFishingDepth()) * .5, deepFishingDepth()];
  const laneLoads = depthLanes.map((lane) => entities.filter((other) => Math.abs((other.baseY ?? other.y) - lane) < 72).length);
  const lightestLoad = Math.min(...laneLoads);
  const availableLanes = depthLanes.filter((_, index) => laneLoads[index] <= lightestLoad + 1);
  const targetDepth = availableLanes[Math.floor(Math.random() * availableLanes.length)];
  const members = 1;
  const baseY = targetDepth + random(-depthSpread, depthSpread);
  for (let member = 0; member < members; member++) {
    const behavior = FISH_BEHAVIORS[Math.floor(Math.random() * FISH_BEHAVIORS.length)];
    entities.push({
      type: plastic ? 'plastic' : shark ? 'shark' : 'fish', kind: item?.kind, label: item?.label, points: item?.points,
      face: plastic ? pickFace(item?.kind) : 0,
      x: startX - direction * member * 34, y: baseY + random(-5, 5), baseY,
      r: radius, direction, speed: plastic ? random(20, 43) : shark ? random(112, 148) : random(48, 58), behavior: shark ? 'shark' : behavior,
      species: plastic ? 0 : Math.floor(Math.random() * 4), tailRate: random(.85, 1.55),
      followingHook: false, surpriseOffset: 0, surpriseTarget: 0, surpriseUntil: 0,
      nextSurpriseAt: random(2.2, 4.8), nextWanderAt: random(.8, 2.2), wanderTargetY: baseY,
      phase: random(0, TAU), phaseSpeed: random(1.5, 3), color: plastic ? item.color : COLORS.fish[Math.floor(Math.random() * COLORS.fish.length)],
      scale: plastic ? (item?.kind === 'net' ? 1.5 : item?.kind === 'bag' ? random(1.65, 1.8) : random(1.58, 1.72)) : 1.35, age: 0,
    });
  }
}

function drawFish(e, t) {
  const wobble = Math.sin(t * .002 * e.phaseSpeed + e.phase) * 2.5;
  const facing = e.direction;
  const swimTilt = Math.sin(t * .0017 * e.phaseSpeed + e.phase) * .045;
  const bodyWidth = e.species === 1 ? .93 : e.species === 2 ? .69 : .79;
  const bodyHeight = e.species === 1 ? .42 : e.species === 2 ? .59 : .52;
  ctx.save(); ctx.translate(e.x, e.y + wobble); ctx.rotate((e.catchRotation || 0) + swimTilt); ctx.scale(facing, 1);
  // tail flick
  const flick = Math.sin(t * .006 * (e.tailRate || 1) + e.phase) * (4 + Math.min(3, e.speed * .04));
  ctx.beginPath(); ctx.moveTo(-e.r * .59, -2); ctx.lineTo(-e.r * 1.1, -e.r * .54 + flick * .15); ctx.lineTo(-e.r * 1.08, e.r * .56 + flick * .15); ctx.closePath(); ctx.fillStyle = e.color; ctx.globalAlpha = .78; ctx.fill(); ctx.globalAlpha = 1;
  if (e.species === 2) {
    ctx.fillStyle = e.color;
    for (let spike = 0; spike < 9; spike++) {
      const angle = Math.PI * 2 * spike / 9;
      const innerX = Math.cos(angle) * e.r * .58, innerY = Math.sin(angle) * e.r * .49;
      ctx.beginPath(); ctx.moveTo(innerX, innerY);
      ctx.lineTo(Math.cos(angle - .17) * e.r * .82, Math.sin(angle - .17) * e.r * .72);
      ctx.lineTo(Math.cos(angle + .17) * e.r * .82, Math.sin(angle + .17) * e.r * .72); ctx.closePath(); ctx.fill();
    }
  }
  ctx.beginPath(); ctx.ellipse(0, 0, e.r * bodyWidth, e.r * bodyHeight, 0, 0, TAU); ctx.fillStyle = e.color; ctx.fill();
  ctx.beginPath(); ctx.moveTo(-e.r * .08, -e.r * .33); ctx.lineTo(e.r * .28, -e.r * .66); ctx.quadraticCurveTo(e.r * .43, -e.r * .24, e.r * .12, -e.r * .16); ctx.closePath(); ctx.fillStyle = e.color; ctx.globalAlpha = .86; ctx.fill(); ctx.globalAlpha = 1;
  const finFlick = Math.sin(t * .009 * (e.tailRate || 1) + e.phase) * .18;
  ctx.beginPath(); ctx.ellipse(-e.r * .08, e.r * .2, e.r * .13, e.r * .25, finFlick, 0, TAU); ctx.fillStyle = 'rgba(255,249,226,.42)'; ctx.fill();
  if (e.species === 3) {
    ctx.save(); ctx.globalAlpha = .35; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.3;
    for (let stripe = -1; stripe <= 1; stripe++) {
      const stripeX = stripe * e.r * .22;
      ctx.beginPath(); ctx.moveTo(stripeX - 2, -e.r * .34); ctx.quadraticCurveTo(stripeX + 4, 0, stripeX - 2, e.r * .34); ctx.stroke();
    }
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(e.r * .36, -e.r * .11, Math.max(1.15, e.r * .095), 0, TAU); ctx.fillStyle = '#f7fff2'; ctx.fill();
  ctx.beginPath(); ctx.arc(e.r * .39, -e.r * .1, Math.max(.55, e.r * .049), 0, TAU); ctx.fillStyle = '#122c40'; ctx.fill();
  ctx.strokeStyle = 'rgba(10, 53, 68, .46)'; ctx.lineWidth = .9; ctx.beginPath(); ctx.arc(e.r * .21, 0, e.r * .23, -.75, .72); ctx.stroke();
  if (e.r > 17) {
    ctx.beginPath(); ctx.ellipse(-e.r * .11, -e.r * .015, e.r * .105, e.r * .17, 0, 0, TAU); ctx.fillStyle = 'rgba(255,249,226,.35)'; ctx.fill();
  }
  ctx.restore();
}

function drawShark(e, t) {
  const r = e.r, flick = Math.sin(t * .009 + e.phase) * r * .11;
  ctx.save(); ctx.translate(e.x, e.y + Math.sin(t * .002 + e.phase) * 3); ctx.scale(e.direction, 1);
  ctx.globalAlpha = .16; ctx.fillStyle = '#031c2e'; ctx.beginPath(); ctx.ellipse(0, r * .5, r * .95, r * .18, 0, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
  // Broad tail, dorsal fin and pectoral fins give the fast silhouette a clear shark profile.
  ctx.fillStyle = '#6e9ca5';
  ctx.beginPath(); ctx.moveTo(-r * .58, 0); ctx.lineTo(-r * 1.22, -r * .56 + flick); ctx.lineTo(-r * 1.08, 0); ctx.lineTo(-r * 1.22, r * .48 + flick); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-r * .22, -r * .17); ctx.lineTo(-r * .03, -r * .8); ctx.lineTo(r * .26, -r * .15); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-r * .18, r * .1); ctx.lineTo(r * .19, r * .59); ctx.lineTo(r * .43, r * .16); ctx.closePath(); ctx.fill();
  const body = ctx.createLinearGradient(0, -r * .4, 0, r * .38);
  body.addColorStop(0, '#779da4'); body.addColorStop(.53, '#adc4bd'); body.addColorStop(.55, '#e0ddc8'); body.addColorStop(1, '#b7d0c7');
  ctx.beginPath(); ctx.ellipse(0, 0, r * .78, r * .34, 0, 0, TAU); ctx.fillStyle = body; ctx.fill();
  ctx.beginPath(); ctx.moveTo(r * .63, -r * .03); ctx.lineTo(r * .91, r * .04); ctx.lineTo(r * .63, r * .12); ctx.closePath(); ctx.fillStyle = '#263f50'; ctx.fill();
  ctx.beginPath(); ctx.arc(r * .49, -r * .12, r * .045, 0, TAU); ctx.fillStyle = '#f8f1d8'; ctx.fill();
  ctx.beginPath(); ctx.arc(r * .5, -r * .12, r * .023, 0, TAU); ctx.fillStyle = '#152c3d'; ctx.fill();
  ctx.restore();
}

function drawWhale(e, t) {
  const r = e.r, p = clamp(e.age / e.duration, 0, 1);
  // Dive in from the deep, breach above the surface, then arc back below.
  const diveY = deepFishingDepth() + 20;
  const breachY = surfaceY - r * .9;
  let y;
  if (p < .25) y = diveY + (surfaceY + r * .1 - diveY) * (p / .25);
  else if (p < .62) y = surfaceY + r * .1 - Math.sin((p - .25) / .37 * Math.PI) * (r * 1.65);
  else y = surfaceY + r * .1 + (diveY - surfaceY - r * .1) * ((p - .62) / .38);
  const x = e.x, tail = Math.sin(t * .003 + e.phase) * r * .09;
  ctx.save(); ctx.translate(x, y); ctx.scale(e.direction, 1);
  // Body gradients and pale underside keep the giant whale readable at a glance.
  const body = ctx.createLinearGradient(0, -r * .52, 0, r * .38);
  body.addColorStop(0, '#477f91'); body.addColorStop(.52, '#70a8b0'); body.addColorStop(1, '#c2d8cc');
  ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.02, r * .48, -.05, Math.PI, TAU); ctx.quadraticCurveTo(r * .9, r * .54, -r * .55, r * .33); ctx.quadraticCurveTo(-r, r * .19, -r * 1.02, 0); ctx.fill();
  ctx.fillStyle = '#528796'; ctx.beginPath(); ctx.moveTo(-r * .82, 0); ctx.lineTo(-r * 1.2, -r * .28 + tail); ctx.lineTo(-r * 1.14, 0); ctx.lineTo(-r * 1.2, r * .27 + tail); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#6098a3'; ctx.beginPath(); ctx.moveTo(-r * .18, r * .22); ctx.quadraticCurveTo(r * .16, r * .43, r * .49, r * .53); ctx.quadraticCurveTo(r * .29, r * .57, r * .08, r * .4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e4eee0'; ctx.beginPath(); ctx.arc(r * .76, -r * .09, r * .025, 0, TAU); ctx.fill();
  ctx.restore();
  // Small surface spray during the leap gives it weight without a physics cost.
  if (p > .25 && p < .64 && Math.abs(y - surfaceY) < r * .45) {
    ctx.save(); ctx.globalAlpha = .35; ctx.strokeStyle = '#d3f5eb'; ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * r * .48, surfaceY + 4); ctx.quadraticCurveTo(x + i * r * .6, surfaceY - 12, x + i * r * .72, surfaceY - 23 - Math.abs(i) * 3); ctx.stroke(); }
    ctx.restore();
  }
}

function drawPlastic(e, t) {
  const haloRadius = Math.max(20, (e.r || 18) * .92);
  const pulse = .8 + Math.sin(t * .004 + e.phase) * .08;
  ctx.save();
  const glow = ctx.createRadialGradient(e.x, e.y, 2, e.x, e.y, haloRadius * 1.55);
  glow.addColorStop(0, `${e.color}22`); glow.addColorStop(1, `${e.color}00`);
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(e.x, e.y, haloRadius * 1.55, 0, TAU); ctx.fill();
  ctx.globalAlpha = pulse * .67; ctx.strokeStyle = e.color; ctx.lineWidth = 1.15; ctx.setLineDash([3.5, 3]);
    ctx.beginPath(); ctx.ellipse(e.x, e.y, haloRadius, haloRadius * .72, 0, 0, TAU); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.translate(e.x, e.y + Math.sin(t * .0017 + e.phase) * 3.2); ctx.rotate((e.catchRotation || 0) + Math.sin(t * .001 + e.phase) * (e.kind === 'net' ? .08 : .15)); ctx.scale(e.scale, e.scale);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // The face is the collectible: a die-cut sticker, white outline and all.
  const faceSize = Math.max(26, (e.r || 28) * 2.35) * STICKER_PAD / Math.max(.55, e.scale);
  const faceImage = FACE_IMAGES[e.face];
  if (faceImage && faceImage.complete && faceImage.naturalWidth) {
    // The drop shadow is baked into the sticker PNG. A shadowBlur on a drawImage is one of
    // the most expensive things a phone canvas can do, and it grew with every sticker on screen.
    const faceW = faceSize * (faceImage.naturalWidth / faceImage.naturalHeight);
    ctx.drawImage(faceImage, -faceW / 2, -faceSize / 2, faceW, faceSize);
  } else {
    ctx.beginPath(); ctx.arc(0, 0, Math.max(12, (e.r || 28) / Math.max(.55, e.scale)), 0, TAU);
    ctx.fillStyle = 'rgba(8, 44, 64, .92)'; ctx.fill();
    ctx.strokeStyle = e.color; ctx.lineWidth = 2; ctx.stroke();
  }
  // Close the sticker transform here, not at the end of the function: the tag below is placed
  // in screen space, and leaving this save open pushed one state onto the canvas stack every
  // frame for every sticker on screen. That stack grew into the thousands, which is what made
  // the picture slow down and what drew the scene twice at an old sticker's offset.
  ctx.restore();
  const tag = `+${e.points}`;
  ctx.font = '500 7px "DM Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let tagWidth = TAG_WIDTHS.get(tag);
  if (tagWidth === undefined) { tagWidth = ctx.measureText(tag).width + 10; TAG_WIDTHS.set(tag, tagWidth); }
  const tagY = e.y + Math.max(22, haloRadius * .78) + 8;
  ctx.save(); ctx.globalAlpha = .9;
  roundedRect(e.x - tagWidth * .5, tagY - 7, tagWidth, 14, 4); ctx.fillStyle = 'rgba(3, 28, 44, .84)'; ctx.fill();
  ctx.strokeStyle = `${e.color}aa`; ctx.lineWidth = .8; ctx.stroke();
  ctx.fillStyle = '#f1ffe2'; ctx.fillText(tag, e.x, tagY); ctx.restore();
}

function drawEntity(e, t, dt) {
  e.age += dt;
  if (e.type === 'whale') {
    e.x += e.direction * e.speed * dt;
    drawWhale(e, t);
    return;
  }
  if (e.type === 'shark') {
    e.y = e.baseY + Math.sin(e.age * 2.5 + e.phase) * 8;
    e.x += e.direction * e.speed * (1 + Math.sin(e.age * 1.7) * .07) * dt;
    drawShark(e, t);
    return;
  }
  if (e.type === 'fish') {
    const rhythm = e.age + e.phase;
    let speedScale = 1 + Math.sin(rhythm * .7) * .035;
    if (e.age >= e.nextSurpriseAt) {
      e.surpriseTarget = random(-24, 24); e.surpriseUntil = e.age + random(.42, .72);
      e.nextSurpriseAt = e.age + random(3.5, 6.5);
      if (mode === 'playing' && Math.hypot(e.x - boatX, e.y - hookY) < 260 && performance.now() - lastFishSfxAt > 900) {
        lastFishSfxAt = performance.now(); playNoiseBurst(.12, .006, 1450); playTone(random(620, 900), .08, 'sine', .012);
      }
    }
    if (e.age > e.surpriseUntil) e.surpriseTarget = 0;
    e.surpriseOffset += (e.surpriseTarget - e.surpriseOffset) * (1 - Math.exp(-dt * 2.8));
    const vertical = Math.sin(rhythm * .88) * 5 + e.surpriseOffset;
    if (e.age < e.surpriseUntil) speedScale += .12;
    if (e.behavior === 'curious') {
      const gapX = boatX - e.x, gapY = hookY - e.y, distance = Math.hypot(gapX, gapY);
      if (distance < 155) e.followingHook = true;
      if (distance > 225) e.followingHook = false;
      if (e.followingHook) {
        const desiredX = boatX - e.direction * 62;
        const desiredY = hookY + (e.y < hookY ? -58 : 58);
        e.x += clamp((desiredX - e.x) * .32, -30, 30) * dt;
        e.y += clamp((desiredY - e.y) * .28, -22, 22) * dt;
      }
    } else if (e.behavior === 'wanderer') {
      if (e.age >= e.nextWanderAt) {
        e.wanderTargetY = clamp(e.baseY + random(-54, 54), fishingDepth(), deepFishingDepth());
        e.nextWanderAt = e.age + random(1.8, 3.4);
      }
      e.baseY += (e.wanderTargetY - e.baseY) * (1 - Math.exp(-dt * .65));
    }
    if (!e.followingHook) e.y = clamp(e.baseY + vertical, fishingDepth() - 32, deepFishingDepth() + 32);
    e.x += e.direction * e.speed * speedScale * dt;
  } else e.x += e.direction * e.speed * dt;
  if (e.type === 'fish') drawFish(e, t); else drawPlastic(e, t);
}

function emit(x, y, color, count = 10, strength = 65) {
  const particleCount = lowPowerDevice ? Math.ceil(count * .6) : count;
  for (let i = 0; i < particleCount; i++) {
    const angle = Math.random() * TAU, speed = random(strength * .28, strength);
    particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 10, r: random(1.5, 3.7), color, life: random(.36, .75), full: .75 });
  }
}

function drawParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= .984; p.vy += 55 * dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    ctx.globalAlpha = Math.min(1, p.life / p.full * 1.8);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (.45 + .55 * p.life / p.full), 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (let i = scorePopups.length - 1; i >= 0; i--) {
    const p = scorePopups[i]; p.life -= dt; p.y -= dt * 32;
    if (p.life <= 0) { scorePopups.splice(i, 1); continue; }
    ctx.globalAlpha = Math.min(1, p.life * 2.3);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '500 15px "DM Mono", monospace';
    ctx.strokeStyle = 'rgba(3,30,45,.7)'; ctx.lineWidth = 3; ctx.strokeText(p.text, p.x, p.y);
    ctx.fillStyle = p.color; ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}

function announce(text, tone = 'positive-toast') {
  ui.toast.textContent = text; ui.toast.className = `toast show ${tone}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { ui.toast.className = 'toast'; }, 1180);
}

function catchEntity(index) {
  const e = entities[index]; entities.splice(index, 1);
  const now = performance.now();
  const launchDirection = Math.sign(e.x - boatX) || e.direction || 1;
  caughtItems.push({
    entity: { ...e }, fromX: e.x, fromY: e.y, startedAt: now,
    baseRadius: e.r, baseScale: e.scale || 1,
    // The catch comes up out of the water onto the deck beside him. Its arc is capped below
    // the gunwale: a tall arc lifted a head-sized sticker up over the fisherman and read as
    // him jumping, even though he never moves.
    launchLift: clamp((e.y + surfaceY - 24) * .5 - (surfaceY - 34), 6, 26),
    launchX: launchDirection * random(20, 38), spin: Math.random() < .5 ? -1 : 1,
  });
  if (e.type === 'plastic') {
    score += e.points; plasticCount++;
    emit(e.x, e.y, '#ccfb82', e.kind === 'net' ? 22 : 18, 112);
    scorePopups.push({ text: `+${e.points}`, x: e.x, y: e.y - 13, color: '#d8ff98', life: .8 });
    announce(`${e.label}  ·  +${e.points} pts`);
    // One sound for the whole swipe: a face that arrives while the previous catch is still
    // fresh joins that event instead of firing its own clip and its own sparkle.
    if (now - catchEventAt > CATCH_EVENT_GAP_MS) {
      catchEventAt = now;
      playPlasticCatch(e.kind);
      playCatchVoice();
    } else {
      catchEventAt = now;
    }
  } else {
    lives--; fishCount++; score -= 50;
    emit(e.x, e.y, '#ffa08b', 18, 105); shake = .22;
    scorePopups.push({ text: '−50  ·  −1 LIFE', x: e.x, y: e.y - 14, color: '#ffab92', life: 1.1 });
    announce('Oops, that’s a fish!  ·  −1 life  ·  −50 pts', 'negative-toast');
    ui.lives.classList.remove('down'); void ui.lives.offsetWidth; ui.lives.classList.add('down');
    playFishCatch();
  }
  syncHud();
  if (e.type === 'plastic') maybeHop(now);
  maybeDance(now);
  if (lives <= 0) finishGame(true);
}

function drawCaughtItems(t) {
  for (let i = caughtItems.length - 1; i >= 0; i--) {
    const caught = caughtItems[i];
    const p = clamp((t - caught.startedAt) / CATCH_FLIGHT_MS, 0, 1);
    const eased = p * p * (3 - 2 * p);
    // Land the catch on the deck beside the fisherman, not on him: a spinning sticker
    // arriving at his head reads as the fisherman jumping about.
    const boatTargetX = boatX + (caught.fromX < boatX ? -44 : 44);
    const deckY = surfaceY - 24;
    const e = caught.entity;
    e.x = caught.fromX + (boatTargetX - caught.fromX) * eased + Math.sin(p * Math.PI) * caught.launchX;
    e.y = caught.fromY + (deckY - caught.fromY) * p - Math.sin(p * Math.PI) * caught.launchLift;
    e.catchRotation = caught.spin * (Math.PI * 3 * p * (1 - p * .25));
    const streak = clamp(1 - p * 2.1, 0, 1);
    if (streak > 0) {
      ctx.save(); ctx.globalAlpha = streak * .58; ctx.strokeStyle = e.type === 'fish' ? 'rgba(255,210,185,.78)' : 'rgba(220,255,183,.82)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      for (let trail = -1; trail <= 1; trail++) {
        const x = e.x + trail * 8;
        ctx.beginPath(); ctx.moveTo(x, e.y + 9); ctx.quadraticCurveTo(x - caught.launchX * .12, e.y + 17, x - caught.launchX * .16, e.y + 24 + streak * 18); ctx.stroke();
      }
      ctx.restore();
    }
    if (e.type === 'shark') { e.r = caught.baseRadius * (1 - eased * .12); drawShark(e, t); }
    else if (e.type === 'fish') { e.r = caught.baseRadius * (1 - eased * .12); drawFish(e, t); }
    else { e.scale = caught.baseScale * (1 - eased * .12); drawPlastic(e, t); }
    if (p > .75) {
      ctx.globalAlpha = (p - .75) * 4;
      ctx.fillStyle = '#d8ff98';
      for (let sparkle = 0; sparkle < 3; sparkle++) {
        const angle = t * .004 + sparkle * TAU / 3;
        ctx.beginPath(); ctx.arc(e.x + Math.cos(angle) * 17, e.y + Math.sin(angle) * 12, 1.7, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (p >= 1) {
      emit(boatTargetX, deckY, e.type === 'fish' || e.type === 'shark' ? '#ffad91' : '#d6ff94', 7, 30);
      caughtItems.splice(i, 1);
    }
  }
}

function tryCatch() {
  if (mode !== 'playing') return;
  for (let i = entities.length - 1; i >= 0; i--) {
    const e = entities[i];
    const dx = Math.abs(e.x - boatX);
    const dy = Math.abs(e.y - (hookY + 5));
    const depthTolerance = e.r + 54;
    if ((e.type === 'fish' || e.type === 'shark' || e.type === 'plastic') && dx < e.r + (e.type === 'plastic' ? 18 : 20) && dy < depthTolerance) {
      catchEntity(i);
      if (mode !== 'playing') return;
      // Keep it to one bite per pass, with room for the hook to travel onward.
      break;
    }
  }
}

function syncHud() {
  ui.score.textContent = score.toLocaleString('en-US');
  const remaining = Math.max(0, Math.ceil((GAME_LENGTH - elapsed) / 1000));
  ui.timer.textContent = `0${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  ui.timer.closest('.hud-stat').classList.toggle('urgent', remaining <= 10);
  ui.lives.textContent = '♥'.repeat(Math.max(lives, 0)) + '♡'.repeat(3 - Math.max(lives, 0));
  ui.lives.setAttribute('aria-label', `${lives} of 3 lives`);
}

function beginGame() {
  initAudio();
  mode = 'playing'; elapsed = 0; score = 0; lives = 3; fishCount = 0; plasticCount = 0;
  entities = []; particles = []; scorePopups = []; startTime = performance.now(); lastSpawn = startTime; spawnIn = .85;
  whaleSpawnAt = startTime + random(8, 13) * 1000;
  shake = 0; boatX = width * .5; hookDepthTarget = middleFishingDepth(); hookY = hookDepthTarget; dragTargetDepth = null;
  handTargetX = .5; handTargetY = .5; previousPalm = null;
  filteredPalmX = null; filteredPalmY = null;
  caughtItems = [];
  celebrateKind = null; celebrateStart = -1e9; danceDone = false;
  ui.intro.hidden = true; ui.end.hidden = true; ui.hud.hidden = false;
  ui.cameraPill.hidden = !cameraReady; ui.lives.classList.remove('down');
  syncHud(); playNoiseBurst(.22, .024, 520); playTone(500, .09, 'sine', .035); setTimeout(() => playTone(720, .12, 'sine', .03), 90);
}

function finishGame(ranOutOfLives) {
  if (mode !== 'playing') return;
  mode = 'end';
  if (ranOutOfLives) { playNoiseBurst(.34, .028, 260); playTone(178, .45, 'triangle', .052); }
  else { [587, 740, 880].forEach((note, index) => setTimeout(() => playTone(note, .24, 'sine', .045), index * 125)); playNoiseBurst(.2, .015, 1350); }
  ui.hud.hidden = true; ui.end.hidden = false;
  ui.finalScore.textContent = `${score < 0 ? '−' : ''}${Math.abs(score).toLocaleString('en-US')}`;
  if (score > bestScore) { bestScore = score; localStorage.setItem('wtf-best', String(bestScore)); }
  ui.bestScore.innerHTML = `BEST DIVE <b>${bestScore < 0 ? '−' : ''}${Math.abs(bestScore).toLocaleString('en-US')}</b>`;
  ui.plasticCaught.textContent = plasticCount;
  ui.fishFreed.textContent = fishCount;
  if (ranOutOfLives) {
    $('#endTitle').innerHTML = 'The fish get to<br><span>swim another day.</span>';
    ui.endEyebrow.textContent = 'THREE LITTLE MISSES';
    ui.endNote.textContent = 'Take a breath, then give it another go.';
    ui.endStamp.textContent = '♡';
  } else {
    $('#endTitle').innerHTML = 'Look at you,<br><span>sea saver.</span>';
    ui.endEyebrow.textContent = 'THE SEA SAYS THANK YOU';
    ui.endNote.textContent = score >= 100 ? 'A cleaner ocean starts with little things.' : 'Every little cleanup counts. Keep going!';
    ui.endStamp.textContent = '✳';
  }
}

function gameTick(t, dt) {
  elapsed = t - startTime;
  if (dragTargetX != null && mode === 'playing') {
    const desiredX = clamp(dragTargetX, 62, width - 62);
    const errorX = desiredX - boatX;
    const maxStep = width * 3.0 * dt;
    boatX += clamp(errorX * (1 - Math.exp(-dt * 14)), -maxStep, maxStep);
  }
  // Dragging up and down reels the hook: the finger's height picks the depth, and drawHook
  // eases the hook towards it so the line visibly lengthens and shortens.
  if (dragTargetDepth != null && mode === 'playing') {
    hookDepthTarget = clamp(dragTargetDepth, fishingDepth(), deepFishingDepth());
  }
  if (handActive) {
    const desiredX = clamp(handTargetX * width, 62, width - 62);
    const errorX = desiredX - boatX;
    const maxStep = width * 3.0 * dt;
    boatX += clamp(errorX * (1 - Math.exp(-dt * 14)), -maxStep, maxStep);
  }
  const depthInput = (activeKeys.has('ArrowDown') || activeKeys.has('s') || activeKeys.has('S') ? 1 : 0)
    - (activeKeys.has('ArrowUp') || activeKeys.has('w') || activeKeys.has('W') ? 1 : 0);
  if (depthInput) {
    hookDepthTarget = clamp(hookDepthTarget + depthInput * (deepFishingDepth() - fishingDepth()) * 1.2 * dt, fishingDepth(), deepFishingDepth());
  }
  if (t - lastSpawn > spawnIn * 1000 && entities.length < (lowPowerDevice ? 12 : 16)) {
    spawnEntity(); lastSpawn = t; spawnIn = random(.68, 1.23);
  }
  if (t >= whaleSpawnAt) {
    const direction = Math.random() < .5 ? 1 : -1;
    entities.push({ type: 'whale', x: direction > 0 ? -190 : width + 190, y: deepFishingDepth(), baseY: deepFishingDepth(),
      direction, speed: random(82, 112), r: clamp(width * .105, 78, 132), age: 0, duration: random(5.2, 6.4), phase: random(0, TAU) });
    whaleSpawnAt = t + random(17, 24) * 1000;
    if (soundOn) { playNoiseBurst(.32, .008, 220); playTone(72, .8, 'sine', .055); }
  }
  for (let i = entities.length - 1; i >= 0; i--) {
    const margin = entities[i].type === 'whale' ? 220 : 60;
    if ((entities[i].direction > 0 && entities[i].x > width + margin) || (entities[i].direction < 0 && entities[i].x < -margin)) entities.splice(i, 1);
  }
  drawBoat(t, dt); drawHook(t, dt);
  for (const e of entities) drawEntity(e, t, dt);
  tryCatch();
  drawCaughtItems(t);
  if (shake > 0) shake = Math.max(0, shake - dt);
  if (elapsed >= GAME_LENGTH) finishGame(false);
  if (Math.floor(elapsed / 300) !== Math.floor((elapsed - dt * 1000) / 300)) syncHud();
}

function audio() {
  if (!soundOn) return null;
  if (!audioContext) {
    try {
      audioContext = new AudioContext();
      audioMaster = audioContext.createGain(); audioMaster.gain.value = .64; audioMaster.connect(audioContext.destination);
    } catch { return null; }
  }
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  return audioContext;
}

function getNoiseBuffer(ac) {
  if (ambientNoiseBuffer && ambientNoiseBuffer.sampleRate === ac.sampleRate) return ambientNoiseBuffer;
  const length = ac.sampleRate * 3;
  ambientNoiseBuffer = ac.createBuffer(1, length, ac.sampleRate);
  const samples = ambientNoiseBuffer.getChannelData(0);
  let brown = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    brown = (brown + .025 * white) / 1.025;
    samples[i] = brown * 2.7 + white * .25;
  }
  return ambientNoiseBuffer;
}

function startAmbient() {
  const ac = audio(); if (!ac) return;
  if (ambientSources.length) { startAmbientBubbleLoop(); return; }
  const noise = getNoiseBuffer(ac);
  const surf = ac.createBufferSource(); surf.buffer = noise; surf.loop = true;
  const surfFilter = ac.createBiquadFilter(); surfFilter.type = 'lowpass'; surfFilter.frequency.value = 520; surfFilter.Q.value = .55;
  const surfGain = ac.createGain(); surfGain.gain.value = .036;
  const swell = ac.createOscillator(); swell.type = 'sine'; swell.frequency.value = .105;
  const swellDepth = ac.createGain(); swellDepth.gain.value = .014;
  swell.connect(swellDepth); swellDepth.connect(surfGain.gain);
  surf.connect(surfFilter); surfFilter.connect(surfGain); surfGain.connect(audioMaster);

  const wind = ac.createBufferSource(); wind.buffer = noise; wind.loop = true;
  const windFilter = ac.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 1350; windFilter.Q.value = .45;
  const windGain = ac.createGain(); windGain.gain.value = .007;
  wind.connect(windFilter); windFilter.connect(windGain); windGain.connect(audioMaster);

  const deepCurrent = ac.createOscillator(); deepCurrent.type = 'sine'; deepCurrent.frequency.value = 58;
  const deepGain = ac.createGain(); deepGain.gain.value = .004;
  deepCurrent.connect(deepGain); deepGain.connect(audioMaster);
  surf.start(); wind.start(); swell.start(); deepCurrent.start();
  ambientSources = [surf, surfFilter, surfGain, swell, swellDepth, wind, windFilter, windGain, deepCurrent, deepGain];
  startAmbientBubbleLoop();
}

function startAmbientBubbleLoop() {
  if (!soundOn || !audioContext || ambientBubbleTimer) return;
  ambientBubbleTimer = setTimeout(() => {
    ambientBubbleTimer = 0;
    if (soundOn && audioContext?.state === 'running') {
      const ac = audio();
      if (ac) {
        const now = ac.currentTime;
        const oscillator = ac.createOscillator(), envelope = ac.createGain();
        oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(random(360, 620), now);
        oscillator.frequency.exponentialRampToValueAtTime(random(170, 270), now + .2);
        envelope.gain.setValueAtTime(.0001, now); envelope.gain.exponentialRampToValueAtTime(.012, now + .035);
        envelope.gain.exponentialRampToValueAtTime(.0001, now + .24);
        oscillator.connect(envelope); envelope.connect(audioMaster); oscillator.start(now); oscillator.stop(now + .25);
      }
      playNoiseBurst(.12, .009, 900);
    }
    startAmbientBubbleLoop();
  }, random(2600, 5200));
}

function initAudio() { const ac = audio(); if (ac) startAmbient(); }

function playTone(frequency, duration, type = 'sine', volume = .045) {
  const ac = audio(); if (!ac) return;
  const oscillator = ac.createOscillator(), gain = ac.createGain();
  oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, ac.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(70, frequency * .72), ac.currentTime + duration);
  gain.gain.setValueAtTime(volume, ac.currentTime); gain.gain.exponentialRampToValueAtTime(.001, ac.currentTime + duration);
  oscillator.connect(gain); gain.connect(audioMaster); oscillator.start(); oscillator.stop(ac.currentTime + duration + .01);
}

function playNoiseBurst(duration = .18, volume = .025, centerFrequency = 900) {
  const ac = audio(); if (!ac) return;
  const source = ac.createBufferSource(), filter = ac.createBiquadFilter(), envelope = ac.createGain();
  source.buffer = getNoiseBuffer(ac);
  filter.type = 'bandpass'; filter.frequency.value = centerFrequency; filter.Q.value = .45;
  envelope.gain.setValueAtTime(.0001, ac.currentTime);
  envelope.gain.exponentialRampToValueAtTime(Math.max(.001, volume), ac.currentTime + .018);
  envelope.gain.exponentialRampToValueAtTime(.0001, ac.currentTime + duration);
  source.connect(filter); filter.connect(envelope); envelope.connect(audioMaster);
  const offset = random(0, Math.max(0, source.buffer.duration - duration));
  source.start(ac.currentTime, offset, duration); source.stop(ac.currentTime + duration + .01);
}

// The catch voice lines. `weight` is how often a line comes up against the others: his own
// two recordings are weighted 2, twice as likely as each of the rest. This list
// is the only place to change either the files or the odds.
// catch-naaporen.mp3 is the one line not confirmed by a transcript: it came back in
// Devanagari, so the evidence for it is the source page's title and its Tamil tag.
const CATCH_VOICE_FILES = [
  { file: 'catch-getdown.mp3', weight: 1 },
  { file: 'catch-paavamfull.mp3', weight: 1 },
  { file: 'catch-timeup.mp3', weight: 1 },
  { file: 'catch-hit.mp3', weight: 1 },
  { file: 'catch-novthappa.mp3', weight: 1 },
  { file: 'catch-ayyoamma.mp3', weight: 1 },
  { file: 'catch-naaporen.mp3', weight: 1 },
  { file: 'catch-ennaprachina.mp3', weight: 1 },
  { file: 'catch-logmeme.mp3', weight: 1 },
  { file: 'catch-uda.mp3', weight: 2 },
  { file: 'catch-haichalo.mp3', weight: 2 },
  { file: 'catch-extra.mp3', weight: 1 },
];
const CATCH_VOICES = CATCH_VOICE_FILES.map(({ file }) => {
  const clip = new Audio(file);
  clip.preload = 'auto';
  clip.volume = .95;
  return clip;
});
let lastCatchVoiceIndex = -1;
// A swipe that collects several faces is one catch event, not several: catches closer
// together than this belong to the same event and share its single sound.
const CATCH_EVENT_GAP_MS = 420;
let catchEventAt = -Infinity;
// Two voice notes, alternating, so a run of quick catches does not sound like one clip looping.
// A line plays only when nothing is speaking. A catch that lands while one is still running
// is silent: it scores, it just does not stack, wait its turn or cut the line short.
function catchVoiceBusy() {
  return CATCH_VOICES.some((clip) => !clip.paused && !clip.ended);
}

// Weighted random line each time, and never the same line twice in a row: the line that just
// played is left out of the draw entirely, so the odds renormalise over the rest.
function pickCatchVoice() {
  const count = CATCH_VOICES.length;
  if (count === 1) { lastCatchVoiceIndex = 0; return CATCH_VOICES[0]; }
  let total = 0;
  for (let i = 0; i < count; i++) if (i !== lastCatchVoiceIndex) total += CATCH_VOICE_FILES[i].weight;
  let roll = Math.random() * total;
  let chosen = -1;
  for (let i = 0; i < count; i++) {
    if (i === lastCatchVoiceIndex) continue;
    roll -= CATCH_VOICE_FILES[i].weight;
    if (roll < 0) { chosen = i; break; }
  }
  if (chosen < 0) chosen = lastCatchVoiceIndex === 0 ? 1 : 0;
  lastCatchVoiceIndex = chosen;
  return CATCH_VOICES[chosen];
}

function playCatchVoice() {
  if (!soundOn || !CATCH_VOICES.length || catchVoiceBusy()) return;
  const clip = pickCatchVoice();
  try {
    clip.currentTime = 0;
    const started = clip.play();
    if (started && started.catch) started.catch(() => {});
  } catch (error) { /* a blocked autoplay is not worth interrupting the game */ }
}

function playPlasticCatch(kind) {
  const notes = { bottle: [690, 920], can: [520, 790], bag: [440, 650], ring: [760, 1030], net: [380, 620, 880] }[kind] || [600, 850];
  playNoiseBurst(.14, .018, kind === 'bag' ? 620 : 1150);
  notes.forEach((note, index) => setTimeout(() => playTone(note, .13, index ? 'sine' : 'triangle', index ? .045 : .055), index * 75));
}

function playFishCatch() {
  playNoiseBurst(.23, .042, 360);
  playTone(205, .17, 'triangle', .064); setTimeout(() => playTone(142, .18, 'sine', .05), 105);
}

function playHookMove(delta) {
  if (!soundOn || performance.now() - lastHookSfxAt < 460) return;
  lastHookSfxAt = performance.now();
  playNoiseBurst(.14, .012, 780);
  playTone(delta < 0 ? 520 : 330, .12, 'sine', .022);
}

function getCameraSummary() {
  const track = mediaStream?.getVideoTracks?.()[0];
  const settings = track?.getSettings?.() || {};
  return {
    active: mediaStream?.active ?? false,
    videoTrackCount: mediaStream?.getVideoTracks?.().length ?? 0,
    trackState: track?.readyState ?? 'unavailable',
    trackEnabled: track?.enabled ?? false,
    trackMuted: track?.muted ?? null,
    width: ui.cameraVideo.videoWidth || settings.width || null,
    height: ui.cameraVideo.videoHeight || settings.height || null,
    frameRate: settings.frameRate ?? null,
    facingMode: settings.facingMode ?? null,
  };
}

function getCameraDebugReport() {
  return JSON.stringify({
    app: 'What the Fish!?', generatedAt: new Date().toISOString(),
    environment: {
      userAgent: navigator.userAgent, secureContext: window.isSecureContext,
      protocol: location.protocol, online: navigator.onLine,
      cameraApiAvailable: !!navigator.mediaDevices?.getUserMedia,
    },
    camera: {
      state: cameraState, permission: cameraPermissionState, ready: cameraReady, loadingTracker: trackerLoading,
      video: getCameraSummary(), videoReadyState: ui.cameraVideo.readyState,
      videoPaused: ui.cameraVideo.paused,
    },
    tracker: {
      delegate: trackerDelegate, model: 'Hand Landmarker', state: handActive ? 'tracking_hand' : cameraReady ? 'searching_for_hand' : 'not-ready',
      handsPerFrame: 1, inferences: handStats.inferences, detections: handStats.detections,
      misses: handStats.misses, lastInferenceMs, lastHandConfidence,
      lastDetectionAgoMs: lastHandDetectedAt ? Math.max(0, Math.round(performance.now() - lastHandDetectedAt)) : null,
      searchElapsedMs: handSearchStartedAt ? Math.max(0, Math.round(performance.now() - handSearchStartedAt)) : null,
      execution: 'classic Web Worker', visionVersion: '0.10.36-rc.20260613', inputSize: `${trackerInputSize}x${Math.round(trackerInputSize * .75)}`,
      controls: 'relative hand motion integrates into horizontal and vertical hook control',
    },
    lastError: cameraError,
    events: debugEvents,
  }, null, 2);
}

function refreshDebugReport() {
  if (!ui.debugReport) return;
  ui.debugReport.textContent = getCameraDebugReport();
}

function cameraLog(event, details = {}) {
  const entry = { time: new Date().toISOString(), event, ...details };
  debugEvents.push(entry);
  if (debugEvents.length > 120) debugEvents.shift();
  const message = `[What the Fish!? camera] ${event} ${JSON.stringify(details)}`;
  if (/error|failed|denied/i.test(event)) console.error(message);
  else if (/not_detected|not_ready|lost/i.test(event)) console.warn(message);
  else console.info(message);
  if (!ui.debugPanel.hidden) refreshDebugReport();
}

async function cameraPermission() {
  if (!navigator.permissions?.query) return 'unsupported';
  try { return (await navigator.permissions.query({ name: 'camera' })).state; }
  catch (error) { return `unavailable (${error.name})`; }
}

async function copyCameraDebugReport() {
  const report = getCameraDebugReport();
  let copied = false;
  try {
    await navigator.clipboard.writeText(report);
    copied = true;
  } catch {
    const field = document.createElement('textarea');
    field.value = report; field.setAttribute('readonly', '');
    field.style.position = 'fixed'; field.style.opacity = '0';
    document.body.appendChild(field); field.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    field.remove();
  }
  if (copied) {
    announce('Camera debug report copied.');
    cameraLog('debug_report_copied', { eventCount: debugEvents.length });
  } else {
    refreshDebugReport();
    announce('Copy failed — select the report text to copy it.', 'negative-toast');
  }
}

async function enableCamera() {
  if (trackerLoading || cameraReady) return;
  ui.debugToggle.hidden = false;
  cameraError = null;
  cameraState = 'camera_check';
  cameraLog('camera_enable_clicked', {
    secureContext: window.isSecureContext, online: navigator.onLine,
    protocol: location.protocol, userAgent: navigator.userAgent,
  });
  cameraPermissionState = await cameraPermission();
  cameraLog('camera_permission_preflight', { state: cameraPermissionState });
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraState = 'camera_api_unavailable';
    cameraError = { name: 'NotSupportedError', message: 'getUserMedia is unavailable; use localhost or HTTPS.' };
    cameraLog('camera_api_unavailable', { secureContext: window.isSecureContext, protocol: location.protocol });
    ui.cameraStatus.textContent = 'Camera needs localhost or HTTPS. Keyboard controls still work.';
    announce('Camera unavailable here. Try the arrow keys or WASD.', 'negative-toast'); return;
  }

  trackerLoading = true; ui.cameraButton.disabled = true;
  ui.cameraButtonText.textContent = 'CONNECTING…';
  ui.cameraStatus.textContent = 'Allow camera access when your browser asks.';
  cameraState = 'requesting_camera_permission';
  let setupStage = 'get_user_media';
  try {
    cameraLog('camera_access_requested', { audio: false, requestedWidth: 320, requestedHeight: 240, requestedFrameRate: 20 });
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
    });
    cameraState = 'camera_connected';
    cameraLog('camera_stream_started', { camera: getCameraSummary() });
    const videoTrack = mediaStream.getVideoTracks()[0];
    for (const eventName of ['mute', 'unmute', 'ended']) {
      videoTrack?.addEventListener(eventName, () => cameraLog('camera_track_' + eventName, { camera: getCameraSummary() }));
    }
    ui.cameraVideo.addEventListener('loadedmetadata', () => cameraLog('video_metadata_loaded', {
      videoWidth: ui.cameraVideo.videoWidth, videoHeight: ui.cameraVideo.videoHeight,
      readyState: ui.cameraVideo.readyState,
    }), { once: true });
    ui.cameraVideo.addEventListener('playing', () => cameraLog('video_playing', {
      videoWidth: ui.cameraVideo.videoWidth, videoHeight: ui.cameraVideo.videoHeight,
      readyState: ui.cameraVideo.readyState,
    }), { once: true });
    ui.cameraVideo.srcObject = mediaStream;
    await ui.cameraVideo.play();
    ui.cameraPreview.hidden = false;
    ui.cameraButtonText.textContent = 'LOADING HAND TRACKER…';
    ui.cameraStatus.textContent = 'Camera connected — loading the lightweight hand tracker…';

    setupStage = 'initialize_hand_worker';
    cameraState = 'loading_hand_model';
    const loadStarted = performance.now();
    const visionVersion = '0.10.36-rc.20260613';
    cameraLog('hand_model_loading', { model: 'Hand Landmarker', delegate: 'GPU with CPU fallback', execution: 'classic Web Worker', visionVersion, handsPerFrame: 1 });
    const worker = new Worker(new URL('./hand-tracker-worker.js', import.meta.url));
    handWorker = worker;
    worker.addEventListener('message', handleHandWorkerMessage);
    worker.addEventListener('error', (event) => handleHandWorkerError(event.message || 'Hand worker failed to start.', {
      name: event.error?.name || 'WorkerError', stage: 'worker_runtime', stack: event.error?.stack || null,
    }));

    const trackerReady = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(reject, new Error('Hand tracker worker did not initialize in time.')), 30000);
      const cleanup = () => {
        clearTimeout(timeout);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };
      const finish = (callback, value) => { cleanup(); callback(value); };
      const onMessage = (event) => {
        if (event.data.type === 'ready') finish(resolve, event.data);
        else if (event.data.type === 'error') finish(reject, new Error(`${event.data.stage || 'worker_setup'}: ${event.data.message}`));
      };
      const onError = (event) => finish(reject, new Error(event.message || 'Hand tracker worker failed to start.'));
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({
        type: 'init',
        bundleUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${visionVersion}/vision_bundle.js`,
        wasmUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${visionVersion}/wasm`,
        modelUrl: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      });
    });

    cameraReady = true; trackerLoading = false; cameraState = 'searching_for_hand';
    handSearchStartedAt = performance.now(); lastHandDiagnosticAt = 0; lastTrackingHeartbeatAt = 0;
    handStats.inferences = 0; handStats.detections = 0; handStats.misses = 0;
    lastInferenceMs = null; lastHandConfidence = null; lastHandDetectedAt = 0;
    handActive = false; handCenterX = .5; handCenterY = .5; handTargetX = .5; handTargetY = .5;
    previousPalm = null; handFramePending = false;
    filteredPalmX = null; filteredPalmY = null;
    hookDepthTarget = middleFishingDepth(); lastVisionTick = 0; lastTimestamp = -1;
    trackerDelegate = trackerReady.delegate || 'CPU';
    trackerMaxInputSize = trackerDelegate === 'GPU' ? 480 : 384;
    trackerInputSize = trackerMaxInputSize;
    inferenceAverageMs = 0; fastInferenceSince = 0; lastQualityChangeAt = performance.now();
    cameraLog('hand_model_ready', { elapsedMs: Math.round(performance.now() - loadStarted), delegate: trackerDelegate, gpuFallbackReason: trackerReady.gpuError || null, execution: 'classic Web Worker', visionVersion });
    cameraLog('hand_search_started', { videoReadyState: ui.cameraVideo.readyState, camera: getCameraSummary(), handsPerFrame: 1, delegate: trackerDelegate, inputSize: `${trackerInputSize}x${Math.round(trackerInputSize * .75)}` });
    ui.cameraPill.hidden = false;
    ui.cameraButtonText.textContent = 'CAMERA READY';
    ui.cameraStatus.textContent = 'Hand tracker ready — show your right hand, palm facing the camera. Move it to steer; hold still to stop.';
    ui.controlHint.innerHTML = 'Move your hand <b>left/right</b> or <b>up/down</b> to move the hook. Hold still to stop.';
    ui.cameraPillText.textContent = 'FIND HAND';
    ui.previewLabel.textContent = 'SHOW RIGHT HAND';
    announce('Hand tracker ready. Show one hand.');
  } catch (error) {
    trackerLoading = false;
    const permission = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
    cameraState = permission ? 'permission_denied' : mediaStream ? 'hand_tracker_setup_failed' : 'camera_setup_failed';
    const workerError = cameraError?.stage?.startsWith('worker_') ? cameraError : null;
    cameraError = workerError || { name: error?.name || 'Error', message: error?.message || String(error), stage: setupStage, stack: error?.stack || null };
    cameraLog(permission ? 'camera_permission_denied' : 'hand_tracker_setup_failed', cameraError);
    if (mediaStream) for (const track of mediaStream.getTracks()) track.stop();
    mediaStream = null; handWorker?.terminate(); handWorker = null; cameraReady = false; handActive = false; handFramePending = false;
    ui.cameraPreview.hidden = true;
    ui.cameraButton.disabled = false;
    ui.cameraButtonText.textContent = 'PLAY WITH CAMERA';
    ui.cameraStatus.textContent = permission
      ? 'Camera permission was blocked. Allow it in browser settings, or use arrow/WASD keys. Open DEBUG for details.'
      : 'Camera/hand tracker setup failed. Open DEBUG to copy details, or use arrow/WASD keys.';
    ui.controlHint.textContent = 'Drag anywhere to steer the hook; the arrow keys and W/S work too.';
  }
}

function reportMissingHand(now, reason, details = {}) {
  if (handActive && now - lastHandDetectedAt > 800) {
    handActive = false; cameraState = 'searching_for_hand';
    previousPalm = null;
    filteredPalmX = null; filteredPalmY = null;
    ui.cameraPreview.classList.remove('tracked');
    cameraLog('hand_tracking_lost', { reason, msSinceLastDetection: Math.round(now - lastHandDetectedAt) });
  }
  ui.cameraPillText.textContent = 'FIND HAND';
  if (!handActive && now - handSearchStartedAt > 1800) {
    ui.previewLabel.textContent = 'NO HAND';
    if (!ui.intro.hidden) ui.cameraStatus.textContent = 'No hand detected. Hold your right hand fully in view, palm facing the camera.';
  }
  if (now - lastHandDiagnosticAt >= 3000) {
    lastHandDiagnosticAt = now;
    cameraLog('hand_not_detected', {
      reason, inferences: handStats.inferences, misses: handStats.misses,
      videoReadyState: ui.cameraVideo.readyState, camera: getCameraSummary(), ...details,
    });
  }
}

function handleHandWorkerError(message, details = {}) {
  handFramePending = false; handActive = false; previousPalm = null;
  filteredPalmX = null; filteredPalmY = null;
  cameraReady = false; handWorker?.terminate(); handWorker = null;
  if (mediaStream) for (const track of mediaStream.getTracks()) track.stop();
  mediaStream = null; ui.cameraVideo.srcObject = null; ui.cameraPreview.hidden = true;
  cameraState = 'inference_error';
  ui.cameraPreview.classList.remove('tracked');
  ui.previewLabel.textContent = 'TRACKER ERROR';
  ui.cameraPillText.textContent = 'CHECK DEBUG';
  ui.cameraButton.disabled = false; ui.cameraButtonText.textContent = 'PLAY WITH CAMERA';
  if (!ui.intro.hidden) ui.cameraStatus.textContent = 'Hand tracking failed. Open DEBUG to copy the error details; keyboard controls still work.';
  cameraError = { name: details.name || 'WorkerError', message, stage: details.stage || 'hand_worker', stack: details.stack || null };
  cameraLog('hand_worker_error', cameraError);
}

function acceptHandPosition(centerX, centerY, now, frameTimestamp, confidence, inferenceMs) {
  handStats.inferences++; handStats.detections++;
  lastInferenceMs = inferenceMs;
  inferenceAverageMs = inferenceAverageMs ? inferenceAverageMs * .82 + inferenceMs * .18 : inferenceMs;
  const qualityNow = performance.now();
  if (qualityNow - lastQualityChangeAt > 2200) {
    let nextSize = trackerInputSize;
    if (inferenceAverageMs > 62 && trackerInputSize > 320) nextSize = trackerInputSize - 64;
    else if (inferenceAverageMs > 44 && trackerInputSize > 320) nextSize = 320;
    else if (inferenceAverageMs < 25) {
      if (!fastInferenceSince) fastInferenceSince = qualityNow;
      if (qualityNow - fastInferenceSince > 5000 && trackerInputSize < trackerMaxInputSize) nextSize = Math.min(trackerMaxInputSize, trackerInputSize + 64);
    } else fastInferenceSince = 0;
    if (nextSize !== trackerInputSize) {
      trackerInputSize = nextSize; lastQualityChangeAt = qualityNow; fastInferenceSince = 0;
      cameraLog('tracker_quality_adjusted', { inferenceAverageMs: Math.round(inferenceAverageMs), inputResolution: `${trackerInputSize}x${Math.round(trackerInputSize * .75)}` });
    }
  }
  lastHandConfidence = confidence == null ? null : Math.round(confidence * 100) / 100;
  const wasTracking = handActive;
  const previousDepth = hookDepthTarget;
  const previous = previousPalm;
  if (!wasTracking) {
    // Re-anchor the relative cursor to the boat on first detection/reacquisition.
    // The palm's absolute location in the camera image is never used as a target.
    handTargetX = clamp(boatX / Math.max(1, width), .015, .985);
    handTargetY = clamp((hookDepthTarget - fishingDepth()) / Math.max(1, deepFishingDepth() - fishingDepth()), 0, 1);
    filteredPalmX = centerX; filteredPalmY = centerY;
  }
  handCenterX += ((1 - centerX) - handCenterX) * .34;
  handCenterY += (centerY - handCenterY) * .34;

  // Track movement between observations, then integrate it into a controllable cursor.
  // This avoids snapping the boat to the hand's absolute camera position.
  if (previous && frameTimestamp - previous.time < 900) {
    const sampleDt = clamp((frameTimestamp - previous.time) / 1000, .001, .12);
    const palmAlpha = 1 - Math.exp(-sampleDt / .055); // ~55 ms jitter filter
    filteredPalmX += (centerX - filteredPalmX) * palmAlpha;
    filteredPalmY += (centerY - filteredPalmY) * palmAlpha;
    let dx = previous.x - filteredPalmX; // mirrored preview direction
    let dy = filteredPalmY - previous.y;
    const sampleLimit = Math.min(.024, sampleDt * .75);
    dx = clamp(dx, -sampleLimit, sampleLimit);
    dy = clamp(dy, -sampleLimit, sampleLimit);
    if (Math.abs(dx) < .0025) dx = 0;
    if (Math.abs(dy) < .0025) dy = 0;
    handTargetX = clamp(handTargetX + dx * 1.75, .005, .995);
    handTargetY = clamp(handTargetY + dy * 1.75, 0, 1);
  } else {
    filteredPalmX = centerX; filteredPalmY = centerY;
  }
  previousPalm = { x: filteredPalmX, y: filteredPalmY, time: frameTimestamp };
  hookDepthTarget = fishingDepth() + (deepFishingDepth() - fishingDepth()) * handTargetY;
  if (mode === 'playing' && Math.abs(hookDepthTarget - previousDepth) > (deepFishingDepth() - fishingDepth()) * .12) playHookMove(hookDepthTarget - previousDepth);

  lastHandDetectedAt = now; handActive = true; cameraState = 'tracking_hand';
  ui.cameraPreview.classList.add('tracked');
  ui.previewLabel.textContent = 'HAND FOUND';
  ui.cameraPillText.textContent = 'HAND TRACKING';
  ui.trackingMark.style.left = (handCenterX * 100) + '%';
  ui.trackingMark.style.top = (handCenterY * 100) + '%';
  if (!wasTracking) {
    cameraLog('hand_detected', { handednessConfidence: lastHandConfidence, inferenceMs: lastInferenceMs, controlMode: 'relative_delta', inputGain: 1.75, inferenceResolution: '384x288' });
    if (!ui.intro.hidden) ui.cameraStatus.textContent = 'Move your hand in any direction to steer. Bigger gestures move farther.';
  } else if (now - lastTrackingHeartbeatAt >= 6000) {
    lastTrackingHeartbeatAt = now;
    cameraLog('hand_tracking_heartbeat', {
      inferences: handStats.inferences, detections: handStats.detections,
      inferenceMs: lastInferenceMs, handednessConfidence: lastHandConfidence,
    });
  }
}

function handleHandWorkerMessage(event) {
  const data = event.data || {};
  if (data.type === 'ready') return;
  if (data.type === 'stage') { cameraLog('hand_worker_' + data.stage, { elapsedMs: data.elapsedMs }); return; }
  if (data.type === 'error') { handleHandWorkerError(data.message, data); return; }
  handFramePending = false;
  const now = performance.now();
  if (data.type === 'miss') {
    handStats.inferences++; handStats.misses++;
    lastInferenceMs = data.inferenceMs;
    reportMissingHand(now, 'no_hand_landmarks', { inferenceMs: lastInferenceMs, execution: 'worker' });
    return;
  }
  if (data.type === 'result') acceptHandPosition(data.centerX, data.centerY, now, data.timestamp, data.confidence, data.inferenceMs);
}

function scheduleHandFrame(now) {
  if (!cameraReady || !handWorker || !mediaStream || handFramePending || now - lastVisionTick < 24) return;
  if (ui.cameraVideo.readyState < 2) return;
  lastVisionTick = now; handFramePending = true;
  createImageBitmap(ui.cameraVideo, { resizeWidth: trackerInputSize, resizeHeight: Math.round(trackerInputSize * .75), resizeQuality: 'low' })
    .then((bitmap) => {
      if (!cameraReady || !handWorker) { bitmap.close(); handFramePending = false; return; }
      const timestamp = Math.max(Math.floor(now), lastTimestamp + 1); lastTimestamp = timestamp;
      handWorker.postMessage({ type: 'frame', bitmap, timestamp }, [bitmap]);
    })
    .catch((error) => handleHandWorkerError(error?.message || String(error), { name: error?.name, stage: 'capture_frame', stack: error?.stack }));
}
let frameErrorCount = 0;
// A bad frame must not stop the loop: log it, put the transform back and keep drawing.
function reportFrameError(error) {
  frameErrorCount += 1;
  if (frameErrorCount > 5) return;
  console.error('[What the Fish!? frame]', error?.message || String(error), error?.stack || '');
}

function paint(t) {
  try {
    const resized = resizePending ? (resizePending = false, resize()) : false;
    if (!lastFrame || resized) lastFrame = t;
    const rawDt = (t - lastFrame) / 1000;
    const dt = Math.min(.04, Math.max(.001, rawDt)); lastFrame = t;
    scheduleHandFrame(t);
    const shakeX = shake > 0 ? Math.sin(t * .13) * shake * 8 : 0;
    ctx.save(); ctx.translate(shakeX, 0);
    drawBackground(t, dt);
    if (mode === 'playing') gameTick(t, dt);
    else if (mode === 'intro') { drawBoat(t, dt); drawHook(t, dt); }
    else {
      drawBoat(t, dt);
      drawHook(t, dt);
      for (const e of entities) drawEntity(e, t, dt);
      drawCaughtItems(t);
    }
    if (particles.length || scorePopups.length) drawParticles(dt);
    ctx.restore();
  } catch (error) {
    try { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); } catch (restoreError) { /* ignore */ }
    reportFrameError(error);
  } finally {
    requestAnimationFrame(paint);
  }
}

ui.start.addEventListener('click', beginGame);
ui.again.addEventListener('click', beginGame);
ui.cameraButton.addEventListener('click', enableCamera);
ui.debugToggle.addEventListener('click', () => {
  ui.debugPanel.hidden = !ui.debugPanel.hidden;
  ui.debugToggle.setAttribute('aria-expanded', String(!ui.debugPanel.hidden));
  if (!ui.debugPanel.hidden) refreshDebugReport();
});
ui.debugClose.addEventListener('click', () => {
  ui.debugPanel.hidden = true;
  ui.debugToggle.setAttribute('aria-expanded', 'false');
});
ui.copyDebug.addEventListener('click', copyCameraDebugReport);
ui.sound.addEventListener('click', () => {
  soundOn = !soundOn; ui.sound.classList.toggle('muted', !soundOn);
  ui.sound.setAttribute('aria-label', soundOn ? 'Mute sound' : 'Turn sound on');
  ui.sound.title = soundOn ? 'Mute sound' : 'Turn sound on';
  if (audioMaster && audioContext) audioMaster.gain.setTargetAtTime(soundOn ? .64 : .0001, audioContext.currentTime, .045);
  if (soundOn) { initAudio(); playTone(560, .09, 'sine', .035); }
});
ui.sound.classList.add('muted');
ui.sound.setAttribute('aria-label', 'Turn sound on');
ui.sound.title = 'Turn sound on';
// Thumb control: drag anywhere on the play area to steer the fisherman.
const dragSurface = document.querySelector('.game-shell') || canvas;
// A pointer is in viewport pixels; the boat is in canvas pixels. Map through the canvas
// box so a canvas that is not at the viewport origin, or a zoomed page, still lines up.
function pointerToCanvasX(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return null;
  return clamp((event.clientX - rect.left) * (width / rect.width), 62, width - 62);
}
// The water column runs from the surface line to the floor of the canvas, and the hook can
// travel from just under the surface to the deep lane. A finger's y is mapped onto that
// column through the canvas box, so the hook lands under the finger whatever the page zoom.
function pointerToCanvasY(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.height) return null;
  return (event.clientY - rect.top) * (height / rect.height);
}
function depthFromPointerY(pointerY) {
  const shallow = fishingDepth(), deep = deepFishingDepth();
  const progress = clamp((pointerY - surfaceY) / Math.max(1, height - surfaceY), 0, 1);
  return clamp(shallow + (deep - shallow) * progress, shallow, deep);
}
dragSurface.addEventListener('pointerdown', (event) => {
  if (mode !== 'playing') return;
  if (event.target.closest('button, a, input, textarea, select, .debug-panel, .topbar')) return;
  const pointerX = pointerToCanvasX(event);
  if (pointerX == null) return;
  dragPointerId = event.pointerId;
  dragTargetX = pointerX;
  const pointerY = pointerToCanvasY(event);
  if (pointerY != null) dragTargetDepth = depthFromPointerY(pointerY);
  if (dragSurface.setPointerCapture) dragSurface.setPointerCapture(event.pointerId);
});
dragSurface.addEventListener('pointermove', (event) => {
  if (dragPointerId !== event.pointerId) return;
  const pointerX = pointerToCanvasX(event);
  if (pointerX != null) dragTargetX = pointerX;
  const pointerY = pointerToCanvasY(event);
  if (pointerY != null) dragTargetDepth = depthFromPointerY(pointerY);
});
const endDrag = (event) => {
  if (dragPointerId !== event.pointerId) return;
  dragPointerId = null; dragTargetX = null; dragTargetDepth = null;
};
dragSurface.addEventListener('pointerup', endDrag);
dragSurface.addEventListener('pointercancel', endDrag);
dragSurface.addEventListener('pointerleave', endDrag);
window.addEventListener('resize', scheduleResize, { passive: true });
window.addEventListener('orientationchange', scheduleResize, { passive: true });
if ('ResizeObserver' in window) new ResizeObserver(scheduleResize).observe(canvas);
window.addEventListener('keydown', (event) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) event.preventDefault();
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'A', 'd', 'D', 'w', 'W', 's', 'S'].includes(event.key)) activeKeys.add(event.key);
  if (!event.repeat && mode === 'playing' && ['ArrowUp', 'w', 'W', 'ArrowDown', 's', 'S'].includes(event.key)) playHookMove(['ArrowUp', 'w', 'W'].includes(event.key) ? -1 : 1);
  if ((event.key === 'Enter' || event.key === ' ') && mode === 'intro') beginGame();
  if (event.key === 'Escape' && mode === 'playing') finishGame(false);
});
window.addEventListener('keyup', (event) => activeKeys.delete(event.key));
window.addEventListener('blur', () => activeKeys.clear());
window.addEventListener('pagehide', () => {
  cameraLog('page_hidden', { camera: getCameraSummary() });
  handWorker?.terminate();
  if (mediaStream) for (const track of mediaStream.getTracks()) track.stop();
});

window.getWhatTheFishDebugReport = getCameraDebugReport;
window.copyWhatTheFishDebugReport = copyCameraDebugReport;

resize();
cameraLog('page_loaded', {
  secureContext: window.isSecureContext, protocol: location.protocol,
  online: navigator.onLine, cameraApiAvailable: !!navigator.mediaDevices?.getUserMedia,
  userAgent: navigator.userAgent,
});
requestAnimationFrame(paint);
