# What the Fish!?

A one-minute ocean-cleanup arcade game. Steer the little boat left and right to guide the hook through the water. Catch the floating faces for points; catching a fish costs 50 points and one of your three lives.

The sea has layered surface motion and moving sunlight. Fish cruise smoothly at a shared pace, with small individual depth changes and brief surprise moves; some cautiously follow a nearby hook, then drift away when it leaves. Every collectible is a face cut from a photo, background removed and outlined like a die-cut sticker, labelled with the points it carries. The captain wears a sticker face too; the skiff, the sea and the fish are unchanged. Sound includes soft surf and bubbles, hook movement cues, fish movement, splashy catches, and end-of-game themes. Audio is synthesized locally with Web Audio.

## Deploy to Cloudflare Pages

The game is static HTML, CSS, and JavaScript in `public/`; it needs no Python server or build step when hosted.

1. Push this repository to GitHub and connect it in Cloudflare **Workers & Pages** using Pages Git integration.
2. Set the build command to empty and the build output directory to `public`.
3. Deploy. The resulting HTTPS site can request webcam access.

For a one-off CLI upload, install Node.js/npm, log in with `npx wrangler login`, create a Pages project with `npx wrangler pages project create what-the-fish`, then upload with `npx wrangler pages deploy public --project-name what-the-fish`.

## Play locally

Run `python app.py` from the repository root to start the optional local preview at `http://127.0.0.1:8000`. Choose **Play with camera** and move your right hand left/right or up/down to move the hook relative to its current position; hold still to stop. Without the camera, use **← →** / **A D** and **↑ ↓** / **W S**. Camera video stays local; hand inference runs on a CPU Web Worker and loads on demand from jsDelivr and Google Storage.
