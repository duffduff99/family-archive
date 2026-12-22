import type { Crop } from '../lib/types';

/**
 * Face *detection* (finding where faces are) runs entirely in the browser with the
 * BlazeFace model served by this app. Nothing leaves the device. It only suggests boxes;
 * a person always decides who is in them. Recognition (guessing who) is not done.
 */

type HumanInstance = {
  load: () => Promise<void>;
  warmup?: () => Promise<unknown>;
  detect: (input: HTMLImageElement | HTMLCanvasElement) => Promise<{ face: { box: [number, number, number, number]; boxScore: number; score: number }[] }>;
};

let human: Promise<HumanInstance> | null = null;

function loadHuman(): Promise<HumanInstance> {
  human ??= (async () => {
    const { Human } = await import('@vladmandic/human');
    const h = new Human({
      modelBasePath: '/models/',
      backend: 'webgl',
      warmup: 'none',
      cacheSensitivity: 0,
      debug: false,
      filter: { enabled: false },
      face: {
        enabled: true,
        detector: { modelPath: 'blazeface.json', rotation: false, maxDetected: 40, minConfidence: 0.35, iouThreshold: 0.2, return: false },
        mesh: { enabled: false },
        iris: { enabled: false },
        description: { enabled: false },
        emotion: { enabled: false },
        antispoof: { enabled: false },
        liveness: { enabled: false },
        attention: { enabled: false },
      },
      body: { enabled: false },
      hand: { enabled: false },
      object: { enabled: false },
      gesture: { enabled: false },
      segmentation: { enabled: false },
    }) as unknown as HumanInstance;
    await h.load();
    return h;
  })().catch((e) => {
    human = null;
    throw e;
  });
  return human;
}

/**
 * Finds faces in an image and returns boxes in the coordinates of the original file
 * (`originalWidth` × `originalHeight`), widened to a head-and-shoulders portrait crop.
 */
export async function detectFaces(img: HTMLImageElement, originalWidth: number, originalHeight: number): Promise<Crop[]> {
  const h = await loadHuman();
  // BlazeFace is tuned for faces that fill a good part of the frame. Group photos have
  // small faces, so also look at overlapping tiles of large images and merge the results.
  const boxes: { box: Crop; score: number }[] = [];
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const regions: Crop[] = [{ left: 0, top: 0, width: nw, height: nh }];
  if (Math.max(nw, nh) > 900) {
    const tile = Math.round(Math.min(nw, nh) * 0.6);
    const step = Math.round(tile * 0.6);
    for (let y = 0; y < nh; y += step) {
      for (let x = 0; x < nw; x += step) {
        regions.push({ left: Math.min(x, Math.max(0, nw - tile)), top: Math.min(y, Math.max(0, nh - tile)), width: Math.min(tile, nw), height: Math.min(tile, nh) });
        if (x + tile >= nw) break;
      }
      if (y + tile >= nh) break;
    }
  }
  const canvas = document.createElement('canvas');
  for (const r of regions) {
    let input: HTMLImageElement | HTMLCanvasElement = img;
    if (regions.length > 1 && r !== regions[0]) {
      canvas.width = r.width;
      canvas.height = r.height;
      canvas.getContext('2d')!.drawImage(img, r.left, r.top, r.width, r.height, 0, 0, r.width, r.height);
      input = canvas;
    }
    const res = await h.detect(input);
    for (const f of res.face) {
      const [x, y, w, hh] = f.box;
      boxes.push({ box: { left: x + r.left, top: y + r.top, width: w, height: hh }, score: f.boxScore ?? f.score });
    }
  }
  // Non-maximum suppression across tiles.
  boxes.sort((a, b) => b.score - a.score);
  const kept: Crop[] = [];
  for (const b of boxes) {
    if (!kept.some((k) => overlap(k, b.box) > 0.3)) kept.push(b.box);
  }
  const sx = originalWidth / nw;
  const sy = originalHeight / nh;
  return kept.map((b) => expandToPortrait({ left: b.left * sx, top: b.top * sy, width: b.width * sx, height: b.height * sy }, originalWidth, originalHeight));
}

function overlap(a: Crop, b: Crop): number {
  const x = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  const inter = x * y;
  return inter / Math.min(a.width * a.height, b.width * b.height);
}

/** Widens a tight face box so the saved crop makes a pleasant square-ish profile picture. */
export function expandToPortrait(b: Crop, maxW: number, maxH: number): Crop {
  const size = Math.max(b.width, b.height) * 1.6;
  const cx = b.left + b.width / 2;
  const cy = b.top + b.height / 2 + b.height * 0.05;
  let left = cx - size / 2;
  let top = cy - size / 2;
  let width = size;
  let height = size;
  if (left < 0) left = 0;
  if (top < 0) top = 0;
  if (left + width > maxW) width = maxW - left;
  if (top + height > maxH) height = maxH - top;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}
