/**
 * Finds faces in a photo and turns each into a "face print" (128 numbers) that is similar for
 * photos of the same person. Runs entirely on this server; no photo or face print leaves it.
 *
 *   YuNet (MIT)        finds faces plus eyes, nose and mouth corners
 *   SFace (Apache 2.0) turns an upright 112x112 face into a face print
 *
 * Both models come from https://github.com/opencv/opencv_zoo and are kept in /models.
 */
import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import sharp, { type Sharp } from 'sharp';
import type { Crop } from '../api-types.js';

/** Bump when the models or this file change in a way that makes stored face prints outdated. */
export const ENGINE_VERSION = 'yunet2026+sface2021/1';
export const PRINT_SIZE = 128;

const MIN_SCORE = 0.7;
/** Faces smaller than this (in pixels) are still offered for tagging, but are too blurry to recognise. */
const MIN_PRINT_PX = 28;
/** Longest side of the copy of the photo that faces are cut from. */
const WORK_MAX = 3000;
/** YuNet handles faces of about 10-300 px, so look at a small copy (close-ups) and a large one (groups). */
const DETECT_SIZES = [640, 1600];

export interface DetectedFace {
  /** Tight box around the face, in pixels of the original photo as displayed. */
  box: Crop;
  score: number;
  print: Float32Array | null;
}

interface RawImage {
  data: Buffer;
  width: number;
  height: number;
}

interface Candidate {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  points: number[];
}

export class FaceEngine {
  private constructor(private detector: ort.InferenceSession, private recognizer: ort.InferenceSession) {}

  static async load(modelsDir: string, threads: number): Promise<FaceEngine> {
    const opts: ort.InferenceSession.SessionOptions = { intraOpNumThreads: threads, interOpNumThreads: 1, logSeverityLevel: 3 };
    return new FaceEngine(
      await ort.InferenceSession.create(join(modelsDir, 'face_detection_yunet_2026may.onnx'), opts),
      await ort.InferenceSession.create(join(modelsDir, 'face_recognition_sface_2021dec.onnx'), opts),
    );
  }

  async analyze(file: string | Buffer): Promise<{ width: number; height: number; faces: DetectedFace[] }> {
    const meta = await sharp(file, { failOn: 'none', limitInputPixels: 400_000_000 }).metadata();
    let width = meta.width ?? 0;
    let height = meta.height ?? 0;
    if ((meta.orientation ?? 1) >= 5) [width, height] = [height, width];
    if (!width || !height) throw new Error('The image has no size.');

    const work = await toRgb(
      sharp(file, { failOn: 'none', limitInputPixels: 400_000_000 }).rotate().resize(WORK_MAX, WORK_MAX, { fit: 'inside', withoutEnlargement: true }),
    );
    const longest = Math.max(work.width, work.height);
    const found: Candidate[] = [];
    for (const size of DETECT_SIZES) {
      if (size !== DETECT_SIZES[0] && longest <= DETECT_SIZES[0]) break;
      found.push(...(await this.detect(work, Math.min(size, longest))));
    }

    const scale = width / work.width;
    const faces: DetectedFace[] = [];
    for (const c of suppressOverlaps(found)) {
      const left = Math.max(0, c.x);
      const top = Math.max(0, c.y);
      const box = {
        left: Math.round(left * scale),
        top: Math.round(top * scale),
        width: Math.round((Math.min(work.width, c.x + c.w) - left) * scale),
        height: Math.round((Math.min(work.height, c.y + c.h) - top) * scale),
      };
      if (box.width < 8 || box.height < 8) continue;
      faces.push({ box, score: c.score, print: Math.min(c.w, c.h) >= MIN_PRINT_PX ? await this.print(work, c.points) : null });
    }
    return { width, height, faces };
  }

  private async detect(img: RawImage, longest: number): Promise<Candidate[]> {
    const scale = longest / Math.max(img.width, img.height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const small = scale === 1 ? img : await toRgb(sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } }).resize(w, h, { fit: 'fill' }));
    // The network needs sides that are multiples of 32: pad with black on the right and bottom.
    const W = Math.ceil(w / 32) * 32;
    const H = Math.ceil(h / 32) * 32;
    const plane = W * H;
    const input = new Float32Array(plane * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 3;
        const d = y * W + x;
        input[d] = small.data[s + 2]; // blue, green, red
        input[d + plane] = small.data[s + 1];
        input[d + plane * 2] = small.data[s];
      }
    }
    const out = await this.detector.run({ [this.detector.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, H, W]) });
    const result: Candidate[] = [];
    for (const stride of [8, 16, 32]) {
      const cls = out[`cls_${stride}`].data as Float32Array;
      const obj = out[`obj_${stride}`].data as Float32Array;
      const bbox = out[`bbox_${stride}`].data as Float32Array;
      const kps = out[`kps_${stride}`].data as Float32Array;
      const cols = W / stride;
      for (let i = 0; i < cls.length; i++) {
        const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
        if (score < MIN_SCORE) continue;
        const c = i % cols;
        const r = Math.floor(i / cols);
        const bw = Math.exp(bbox[i * 4 + 2]) * stride;
        const bh = Math.exp(bbox[i * 4 + 3]) * stride;
        const points: number[] = [];
        for (let n = 0; n < 5; n++) points.push(((kps[i * 10 + n * 2] + c) * stride) / scale, ((kps[i * 10 + n * 2 + 1] + r) * stride) / scale);
        result.push({
          x: ((c + bbox[i * 4]) * stride - bw / 2) / scale,
          y: ((r + bbox[i * 4 + 1]) * stride - bh / 2) / scale,
          w: bw / scale,
          h: bh / scale,
          score,
          points,
        });
      }
    }
    return suppressOverlaps(result);
  }

  /** The face print: the average for the face and its mirror image, scaled to length 1. */
  private async print(img: RawImage, points: number[]): Promise<Float32Array> {
    const face = alignFace(img, points);
    const n = FACE * FACE;
    const batch = [face, new Float32Array(n * 3)];
    for (let p = 0; p < 3; p++) for (let y = 0; y < FACE; y++) for (let x = 0; x < FACE; x++) batch[1][p * n + y * FACE + x] = face[p * n + y * FACE + (FACE - 1 - x)];
    const sum = new Float32Array(PRINT_SIZE);
    for (const input of batch) {
      const out = await this.recognizer.run({ [this.recognizer.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, FACE, FACE]) });
      const v = normalize(out[this.recognizer.outputNames[0]].data as Float32Array);
      for (let i = 0; i < PRINT_SIZE; i++) sum[i] += v[i];
    }
    return normalize(sum);
  }
}

async function toRgb(img: Sharp): Promise<RawImage> {
  const { data, info } = await img.flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels === 3) return { data, width: info.width, height: info.height };
  // Greyscale scans can come back with a single channel.
  const rgb = Buffer.alloc(info.width * info.height * 3);
  for (let i = 0; i < info.width * info.height; i++) rgb.fill(data[i * info.channels], i * 3, i * 3 + 3);
  return { data: rgb, width: info.width, height: info.height };
}

const FACE = 112;
/** Where the eyes, nose and mouth corners belong in the 112x112 picture SFace was trained on. */
const TEMPLATE = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041];

/** Rotates, scales and moves the face so its features sit at TEMPLATE. Returns red, green and blue planes. */
function alignFace(img: RawImage, points: number[]): Float32Array {
  // Least-squares fit of  photo = [a -b; b a] * template + t  over the five points.
  let tx = 0, ty = 0, px = 0, py = 0;
  for (let i = 0; i < 10; i += 2) {
    tx += TEMPLATE[i] / 5;
    ty += TEMPLATE[i + 1] / 5;
    px += points[i] / 5;
    py += points[i + 1] / 5;
  }
  let a = 0, b = 0, norm = 0;
  for (let i = 0; i < 10; i += 2) {
    const u = TEMPLATE[i] - tx, v = TEMPLATE[i + 1] - ty;
    const x = points[i] - px, y = points[i + 1] - py;
    a += u * x + v * y;
    b += u * y - v * x;
    norm += u * u + v * v;
  }
  a /= norm;
  b /= norm;
  // When shrinking a large face, average several samples per output pixel to avoid jagged edges.
  const n = Math.max(1, Math.min(8, Math.round(Math.hypot(a, b))));
  const out = new Float32Array(FACE * FACE * 3);
  for (let y = 0; y < FACE; y++) {
    for (let x = 0; x < FACE; x++) {
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const u = x + (sx + 0.5) / n - 0.5 - tx;
          const v = y + (sy + 0.5) / n - 0.5 - ty;
          sample(img, a * u - b * v + px, b * u + a * v + py, out, y * FACE + x, 1 / (n * n));
        }
      }
    }
  }
  return out;
}

function sample(img: RawImage, x: number, y: number, out: Float32Array, at: number, weight: number): void {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  for (let dy = 0; dy < 2; dy++) {
    const yy = y0 + dy;
    if (yy < 0 || yy >= img.height) continue;
    for (let dx = 0; dx < 2; dx++) {
      const xx = x0 + dx;
      if (xx < 0 || xx >= img.width) continue;
      const w = weight * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      const s = (yy * img.width + xx) * 3;
      for (let p = 0; p < 3; p++) out[p * FACE * FACE + at] += img.data[s + p] * w;
    }
  }
}

function suppressOverlaps(list: Candidate[]): Candidate[] {
  const kept: Candidate[] = [];
  for (const c of [...list].sort((p, q) => q.score - p.score)) {
    const clash = kept.some((k) => {
      const ix = Math.max(0, Math.min(c.x + c.w, k.x + k.w) - Math.max(c.x, k.x));
      const iy = Math.max(0, Math.min(c.y + c.h, k.y + k.h) - Math.max(c.y, k.y));
      return (ix * iy) / Math.min(c.w * c.h, k.w * k.h) > 0.4;
    });
    if (!clash) kept.push(c);
  }
  return kept;
}

function normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const len = Math.sqrt(s) || 1;
  return v.map((x) => x / len);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
