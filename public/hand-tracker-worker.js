let landmarker = null;
let busy = false;
let activeDelegate = 'CPU';

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const started = performance.now();
      self.postMessage({ type: 'stage', stage: 'loading_library', elapsedMs: 0 });
      importScripts(data.bundleUrl);
      const vision = self.Vision;
      self.postMessage({ type: 'stage', stage: 'loading_wasm', elapsedMs: Math.round(performance.now() - started) });
      const files = await vision.FilesetResolver.forVisionTasks(data.wasmUrl);
      const optionsFor = (delegate) => ({
        baseOptions: { modelAssetPath: data.modelUrl, delegate },
        runningMode: 'VIDEO', numHands: 1,
        minHandDetectionConfidence: .22, minHandPresenceConfidence: .24, minTrackingConfidence: .3,
      });
      let gpuError = null;
      self.postMessage({ type: 'stage', stage: 'trying_gpu_delegate', elapsedMs: Math.round(performance.now() - started) });
      try {
        landmarker = await vision.HandLandmarker.createFromOptions(files, optionsFor('GPU'));
        activeDelegate = 'GPU';
      } catch (error) {
        gpuError = error?.message || String(error);
        self.postMessage({ type: 'stage', stage: 'gpu_unavailable_using_cpu', message: gpuError, elapsedMs: Math.round(performance.now() - started) });
        landmarker = await vision.HandLandmarker.createFromOptions(files, optionsFor('CPU'));
        activeDelegate = 'CPU';
      }
      self.postMessage({ type: 'ready', delegate: activeDelegate, gpuError, elapsedMs: performance.now() - started });
    } catch (error) {
      self.postMessage({ type: 'error', stage: 'worker_model_setup', name: error?.name || 'Error', message: error?.message || String(error), stack: error?.stack || null });
    }
    return;
  }

  if (data.type !== 'frame' || !landmarker || busy) {
    data.bitmap?.close();
    return;
  }

  busy = true;
  const started = performance.now();
  try {
    const result = landmarker.detectForVideo(data.bitmap, data.timestamp);
    const landmarks = result.landmarks?.[0];
    if (landmarks?.length >= 21) {
      // Wrist and knuckle roots stay steadier than averaging every finger base
      // when the hand opens, closes, or rotates while steering.
      const palm = [0, 5, 9, 17].map((index) => landmarks[index]);
      const centerX = palm.reduce((sum, point) => sum + point.x, 0) / palm.length;
      const centerY = palm.reduce((sum, point) => sum + point.y, 0) / palm.length;
      self.postMessage({
        type: 'result', centerX, centerY, timestamp: data.timestamp,
        inferenceMs: Math.round((performance.now() - started) * 10) / 10,
        confidence: result.handedness?.[0]?.[0]?.score ?? null, delegate: activeDelegate,
      });
    } else {
      self.postMessage({ type: 'miss', timestamp: data.timestamp, inferenceMs: Math.round((performance.now() - started) * 10) / 10 });
    }
  } catch (error) {
    self.postMessage({ type: 'error', stage: 'detect_for_video', name: error?.name || 'Error', message: error?.message || String(error), stack: error?.stack || null });
  } finally {
    data.bitmap.close();
    busy = false;
  }
};
