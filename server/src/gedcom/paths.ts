/**
 * GEDCOM 7 stores file locations in FILE as URI references. Files on the archive share are
 * stored as paths relative to the root of the mounted folder, with each path segment
 * percent-encoded (so "Mom's side/Letters/1923 letter.pdf" becomes
 * "Mom%27s%20side/Letters/1923%20letter.pdf").
 */

export type FileRef =
  | { kind: 'local'; path: string } // relative to the archive root, "/"-separated, decoded
  | { kind: 'external'; url: string } // http(s) etc.
  | { kind: 'absolute'; path: string }; // an absolute path from another computer (cannot be resolved here)

const UNRESERVED = /[A-Za-z0-9\-._~!$&'()*+,;=:@]/;

export function encodePathSegment(seg: string): string {
  let out = '';
  for (const ch of seg) {
    if (UNRESERVED.test(ch) && ch !== "'") out += ch;
    else out += encodeURIComponent(ch).replace(/'/g, '%27');
  }
  return out;
}

/** Relative archive path -> GEDCOM 7 FILE payload. */
export function pathToFileUri(relPath: string): string {
  return normalizeRelPath(relPath)
    .split('/')
    .map(encodePathSegment)
    .join('/');
}

/** GEDCOM 7 FILE payload -> where the file lives. */
export function fileUriToRef(uri: string): FileRef {
  const v = uri.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
    if (/^file:\/\//i.test(v)) return { kind: 'absolute', path: safeDecode(v.replace(/^file:\/\/(localhost)?/i, '')) };
    return { kind: 'external', url: v };
  }
  if (/^[a-z]:[\\/]/i.test(v) || v.startsWith('/') || v.startsWith('\\\\')) return { kind: 'absolute', path: v };
  return { kind: 'local', path: normalizeRelPath(safeDecode(v)) };
}

/**
 * A FILE value from a GEDCOM 5.5.1 file (a plain path or URL) -> GEDCOM 7 FILE payload.
 */
export function legacyFileToUri(value: string): string {
  const v = value.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v; // already a URL
  if (/^[a-z]:[\\/]/i.test(v)) return 'file:///' + v.replace(/\\/g, '/').split('/').map(encodePathSegment).join('/').replace(/%3A/i, ':');
  if (v.startsWith('/')) return 'file://' + v.split('/').map(encodePathSegment).join('/');
  return pathToFileUri(v.replace(/\\/g, '/'));
}

/** GEDCOM 7 FILE payload -> a plain path for a GEDCOM 5.5.1 file. */
export function fileUriToLegacy(uri: string): string {
  const ref = fileUriToRef(uri);
  if (ref.kind === 'external') return ref.url;
  return ref.path;
}

export function normalizeRelPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.')
    .join('/');
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', heic: 'image/heic', avif: 'image/avif',
  pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  txt: 'text/plain', htm: 'text/html', html: 'text/html',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function mediaTypeForPath(p: string): string {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  return MEDIA_TYPES[ext] ?? 'application/octet-stream';
}

/** GEDCOM 5.5.1 FORM (a file extension like "jpg") -> media type. */
export function legacyFormToMediaType(form: string): string {
  const f = form.trim().toLowerCase();
  if (f.includes('/')) return f;
  return MEDIA_TYPES[f] ?? `application/x-${f.replace(/[^a-z0-9.+-]/g, '') || 'unknown'}`;
}

/** Media type -> GEDCOM 5.5.1 FORM value. */
export function mediaTypeToLegacyForm(mediaType: string): string {
  const mt = mediaType.toLowerCase();
  if (mt === 'image/jpeg') return 'jpg';
  if (mt === 'image/tiff') return 'tif';
  if (mt === 'video/quicktime') return 'mov';
  if (mt === 'audio/mpeg') return 'mp3';
  if (mt.startsWith('application/x-')) return mt.slice('application/x-'.length);
  return mt.split('/').pop() ?? mt;
}

export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'other';

export function fileKind(p: string): FileKind {
  const mt = mediaTypeForPath(p);
  if (mt === 'application/pdf') return 'pdf';
  if (mt.startsWith('image/')) return 'image';
  if (mt.startsWith('video/')) return 'video';
  if (mt.startsWith('audio/')) return 'audio';
  return 'other';
}
