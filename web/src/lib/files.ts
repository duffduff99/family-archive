import type { Crop, FileKind, PhotoRef } from './types';

export function rawUrl(path: string, download = false): string {
  return `/api/files/raw?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`;
}

export function previewUrl(path: string): string {
  return `/api/files/preview?path=${encodeURIComponent(path)}`;
}

export function thumbUrl(path: string, size: 64 | 128 | 256 | 512 = 256, crop?: Crop): string {
  let u = `/api/files/thumb?size=${size}&path=${encodeURIComponent(path)}`;
  if (crop) u += `&crop=${[crop.left, crop.top, crop.width, crop.height].map((n) => Math.round(n)).join(',')}`;
  return u;
}

export function photoUrl(photo: PhotoRef | undefined, size: 64 | 128 | 256 | 512 = 128): string | undefined {
  return photo ? thumbUrl(photo.path, size, photo.crop) : undefined;
}

export function fileName(path: string): string {
  return path.split('/').pop() ?? path;
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export const KIND_LABEL: Record<FileKind, string> = { image: 'Photo', pdf: 'PDF', video: 'Video', audio: 'Audio', other: 'File' };

/** Link to the viewer, keeping the archive listing's filters so prev/next follow the same list. */
export function viewerHref(path: string, context?: URLSearchParams | Record<string, string>): string {
  const p = new URLSearchParams(context instanceof URLSearchParams ? context : (context ?? {}));
  p.set('path', path);
  return `/archive/file?${p.toString()}`;
}
