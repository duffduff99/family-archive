import type { GedcomDoc, GedcomVersion, GNode, ParseResult } from './types.js';

/**
 * Decode raw file bytes to text.
 * GEDCOM 7 is always UTF-8. Older files may be UTF-8, UTF-16 or (rarely) ANSI/ANSEL.
 */
export function decodeGedcomBytes(buf: Uint8Array, warnings: string[]): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  // UTF-16 without BOM: "0 HEAD" starts with "0\0" (LE) or "\00" (BE)
  if (buf[0] === 0x30 && buf[1] === 0x00) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0x00 && buf[1] === 0x30) return new TextDecoder('utf-16be').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    const head = new TextDecoder('latin1').decode(buf.subarray(0, 4000));
    const charset = /\n\s*1\s+CHAR\s+(\S+)/.exec(head)?.[1]?.toUpperCase();
    warnings.push(
      `The file is not valid UTF-8${charset ? ` (it declares ${charset})` : ''}; it was read as Windows-1252. ` +
        'Check names with accented letters after the import.',
    );
    return new TextDecoder('windows-1252').decode(buf);
  }
}

const LINE_RE = /^\s*(\d+)[ \t]+(?:@([^@\s]+)@[ \t]+)?([A-Za-z0-9_]+)(?:[ \t](.*))?$/;
const POINTER_RE = /^@([^@#\s][^@\s]*)@$/;

function detectVersion(lines: string[]): GedcomVersion {
  // Look for HEAD > GEDC > VERS within the header only.
  let inGedc = false;
  for (const line of lines.slice(0, 200)) {
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const level = Number(m[1]);
    if (level === 0 && m[3].toUpperCase() !== 'HEAD') break;
    if (level === 1) inGedc = m[3].toUpperCase() === 'GEDC';
    if (inGedc && level === 2 && m[3].toUpperCase() === 'VERS') {
      return (m[4] ?? '').trim().startsWith('7') ? '7' : '5.5.1';
    }
  }
  return '5.5.1';
}

export function parseGedcom(input: string | Uint8Array): ParseResult {
  const warnings: string[] = [];
  const text = typeof input === 'string' ? input.replace(/^\uFEFF/, '') : decodeGedcomBytes(input, warnings);
  const lines = text.split(/\r\n|\r|\n/);
  const version = detectVersion(lines);

  const roots: GNode[] = [];
  const stack: GNode[] = []; // stack[level] = last node seen at that level
  let badLines = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const m = LINE_RE.exec(line);
    if (!m) {
      badLines++;
      if (badLines <= 5) warnings.push(`Line ${i + 1} could not be read and was skipped: "${line.slice(0, 80)}"`);
      continue;
    }
    let level = Number(m[1]);
    const xref = m[2];
    const tag = m[3].toUpperCase();
    const raw = m[4];

    if (tag === 'CONT' || tag === 'CONC') {
      const parent = stack[level - 1];
      if (parent) {
        const add = unescapeText(raw ?? '', version);
        parent.value = (parent.value ?? '') + (tag === 'CONT' ? '\n' : '') + add;
        continue;
      }
    }

    if (level > stack.length) {
      warnings.push(`Line ${i + 1} skips a level; it was attached to the nearest parent.`);
      level = stack.length;
    }

    const n: GNode = { tag, children: [] };
    if (xref) n.xref = xref;
    if (raw !== undefined && raw !== '') {
      const p = POINTER_RE.exec(raw);
      if (p) n.pointer = p[1];
      else n.value = unescapeText(raw, version);
    }

    if (level === 0) roots.push(n);
    else stack[level - 1].children.push(n);
    stack.length = level;
    stack[level] = n;
  }
  if (badLines > 5) warnings.push(`${badLines} lines in total could not be read and were skipped.`);

  const doc = buildDoc(roots, warnings);
  return { doc, version, warnings };
}

function unescapeText(raw: string, version: GedcomVersion): string {
  if (version === '7') return raw.startsWith('@@') ? raw.slice(1) : raw;
  // 5.5.x: every literal @ is written as @@.
  return raw.replace(/@@/g, '@');
}

function buildDoc(roots: GNode[], warnings: string[]): GedcomDoc {
  let head = roots.find((r) => r.tag === 'HEAD');
  if (!head) {
    warnings.push('The file has no header (HEAD); a new one was created.');
    head = { tag: 'HEAD', children: [] };
  }
  const records = roots.filter((r) => r.tag !== 'HEAD' && r.tag !== 'TRLR');
  return { head, records };
}
