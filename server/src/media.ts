/**
 * Thumbnails and previews, generated on demand and cached in <DATA_DIR>/cache.
 * The cache can be deleted at any time; it is rebuilt as pages are viewed.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { Crop } from './api-types.js';
import type { DB } from './db.js';
import { EditError } from './gedcom/edit.js';
import { fileKind } from './gedcom/paths.js';

const execFileP = promisify(execFile);

export const THUMB_SIZES = [64, 128, 256, 512] as const;
const PREVIEW_MAX = 2400;
const CACHE_VERSION = 'v1';

sharp.cache(false);
sharp.concurrency(2);

export class MediaService {
  private inflight = new Map<string, Promise<string>>();
  private active = 0;
  private queue: (() => void)[] = [];
  private pdftoppm: boolean | null = null;

  constructor(private cacheDir: string, private db: DB, private log: (msg: string) => void = () => {}) {
    mkdirSync(join(cacheDir, 'thumbs'), { recursive: true });
    mkdirSync(join(cacheDir, 'previews'), { recursive: true });
  }

  async hasPdfRenderer(): Promise<boolean> {
    if (this.pdftoppm === null) {
      try {
        await execFileP('pdftoppm', ['-v']);
        this.pdftoppm = true;
      } catch (e) {
        // pdftoppm -v prints to stderr and may exit non-zero on some versions; ENOENT means missing.
        this.pdftoppm = (e as NodeJS.ErrnoException).code !== 'ENOENT';
      }
      if (!this.pdftoppm) this.log('pdftoppm (poppler-utils) not found: PDF thumbnails are disabled.');
    }
    return this.pdftoppm;
  }

  /** Pixel size of an image as it is displayed (EXIF rotation applied). */
  async dimensions(relPath: string, absPath: string): Promise<{ width: number; height: number } | undefined> {
    if (fileKind(relPath) !== 'image') return undefined;
    const st = statSync(absPath);
    const row = this.db.prepare('SELECT * FROM file_meta WHERE path = ?').get(relPath) as
      | { size: number; mtime_ms: number; width: number | null; height: number | null }
      | undefined;
    if (row && row.size === st.size && Math.round(row.mtime_ms) === Math.round(st.mtimeMs) && row.width && row.height) {
      return { width: row.width, height: row.height };
    }
    try {
      const meta = await sharp(absPath, { failOn: 'none' }).metadata();
      let width = meta.width ?? 0;
      let height = meta.height ?? 0;
      if ((meta.orientation ?? 1) >= 5) [width, height] = [height, width];
      this.db
        .prepare('INSERT OR REPLACE INTO file_meta (path, size, mtime_ms, width, height) VALUES (?, ?, ?, ?, ?)')
        .run(relPath, st.size, Math.round(st.mtimeMs), width, height);
      return { width, height };
    } catch {
      return undefined;
    }
  }

  /** Square-ish thumbnail (WebP). With a crop, shows just that region (e.g. one face in a group photo). */
  async thumbnail(relPath: string, absPath: string, size: number, crop?: Crop): Promise<string> {
    if (!THUMB_SIZES.includes(size as (typeof THUMB_SIZES)[number])) throw new EditError('Unsupported thumbnail size.');
    const kind = fileKind(relPath);
    if (kind !== 'image' && kind !== 'pdf') throw new EditError('No thumbnail for this kind of file.', 404);
    const st = statSync(absPath);
    const key = hashKey([CACHE_VERSION, relPath, st.size, Math.round(st.mtimeMs), size, crop ? `${crop.left},${crop.top},${crop.width},${crop.height}` : '']);
    const out = join(this.cacheDir, 'thumbs', key.slice(0, 2), `${key}.webp`);
    return this.once(out, async () => {
      let input: Buffer | string = absPath;
      if (kind === 'pdf') {
        if (!(await this.hasPdfRenderer())) throw new EditError('PDF thumbnails are not available.', 404);
        input = await renderPdfPage(absPath, 600);
      }
      let img = sharp(input, { failOn: 'none', limitInputPixels: 400_000_000 }).rotate();
      if (crop) {
        const meta = await sharp(input, { failOn: 'none' }).metadata();
        let w = meta.width ?? 0;
        let h = meta.height ?? 0;
        if ((meta.orientation ?? 1) >= 5) [w, h] = [h, w];
        const r = clampCrop(crop, w, h);
        if (r) img = img.extract(r);
      }
      mkdirSync(join(out, '..'), { recursive: true });
      await img
        .resize(size, size, { fit: crop ? 'cover' : 'inside', withoutEnlargement: !crop, position: 'attention' })
        .webp({ quality: 78 })
        .toFile(out);
      return out;
    });
  }

  /** A browser-friendly, size-limited copy of an image (also converts TIFF and other formats). */
  async preview(relPath: string, absPath: string): Promise<string> {
    if (fileKind(relPath) !== 'image') throw new EditError('Previews are only made for images.', 404);
    const st = statSync(absPath);
    const key = hashKey([CACHE_VERSION, 'preview', relPath, st.size, Math.round(st.mtimeMs)]);
    const out = join(this.cacheDir, 'previews', key.slice(0, 2), `${key}.jpg`);
    return this.once(out, async () => {
      mkdirSync(join(out, '..'), { recursive: true });
      await sharp(absPath, { failOn: 'none', limitInputPixels: 400_000_000 })
        .rotate()
        .resize(PREVIEW_MAX, PREVIEW_MAX, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 86, mozjpeg: true })
        .toFile(out);
      return out;
    });
  }

  /** Generate a file at most once, even with many simultaneous requests; at most 3 at a time. */
  private once(out: string, make: () => Promise<string>): Promise<string> {
    if (existsSync(out)) return Promise.resolve(out);
    let p = this.inflight.get(out);
    if (!p) {
      p = this.limit(make).finally(() => this.inflight.delete(out));
      this.inflight.set(out, p);
    }
    return p;
  }

  private async limit<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= 3) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

async function renderPdfPage(absPath: string, width: number): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'fa-pdf-'));
  try {
    const prefix = join(dir, 'page');
    await execFileP('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-png', '-scale-to', String(width), absPath, prefix], {
      timeout: 30_000,
    });
    return await readFile(`${prefix}.png`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function clampCrop(c: Crop, w: number, h: number) {
  const left = Math.max(0, Math.min(Math.round(c.left), w - 1));
  const top = Math.max(0, Math.min(Math.round(c.top), h - 1));
  const width = Math.max(1, Math.min(Math.round(c.width), w - left));
  const height = Math.max(1, Math.min(Math.round(c.height), h - top));
  if (!w || !h) return undefined;
  return { left, top, width, height };
}

function hashKey(parts: (string | number)[]): string {
  return createHash('sha1').update(parts.join('\u0000')).digest('hex');
}
