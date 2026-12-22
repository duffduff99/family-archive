import type { GedcomDoc, GedcomVersion, GNode } from './types.js';

const MAX_551_VALUE = 200; // 5.5.1 limits a line to 255 characters; keep well below.

/**
 * Write a document as GEDCOM text.
 * The document must already be structured for the target version (see convert.ts).
 */
export function serializeGedcom(doc: GedcomDoc, version: GedcomVersion): string {
  const out: string[] = [];
  const nl = version === '7' ? '\n' : '\r\n';
  writeNode(doc.head, 0, version, out);
  for (const r of doc.records) writeNode(r, 0, version, out);
  out.push('0 TRLR');
  const text = out.join(nl) + nl;
  // 5.5.1 readers (and Windows tools) expect a byte-order mark on UTF-8 files.
  return version === '5.5.1' ? '\uFEFF' + text : text;
}

function writeNode(n: GNode, level: number, version: GedcomVersion, out: string[]): void {
  let line = `${level}`;
  if (n.xref) line += ` @${n.xref}@`;
  line += ` ${n.tag}`;

  if (n.pointer) {
    out.push(`${line} @${n.pointer}@`);
  } else if (n.value !== undefined && n.value !== '') {
    const parts = n.value.split(/\r\n|\r|\n/);
    pushValue(line, parts[0], level, version, out);
    for (const p of parts.slice(1)) pushValue(`${level + 1} CONT`, p, level + 1, version, out);
  } else {
    out.push(line);
  }
  for (const c of n.children) writeNode(c, level + 1, version, out);
}

function pushValue(prefix: string, value: string, level: number, version: GedcomVersion, out: string[]): void {
  const escaped = escapeText(value, version);
  if (version === '7' || escaped.length <= MAX_551_VALUE) {
    out.push(escaped === '' ? prefix : `${prefix} ${escaped}`);
    return;
  }
  // 5.5.1: split long values with CONC. Never split next to a space (some readers trim them),
  // and never split an "@@" escape or a surrogate pair.
  const chunks: string[] = [];
  let rest = escaped;
  while (rest.length > MAX_551_VALUE) {
    let cut = MAX_551_VALUE;
    while (
      cut > 20 &&
      (rest[cut] === ' ' ||
        rest[cut - 1] === ' ' ||
        (rest[cut - 1] === '@' && rest[cut] === '@') ||
        isLowSurrogate(rest.charCodeAt(cut)))
    ) {
      cut--;
    }
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  chunks.push(rest);
  out.push(`${prefix} ${chunks[0]}`);
  for (const c of chunks.slice(1)) out.push(`${level + 1} CONC ${c}`);
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function escapeText(value: string, version: GedcomVersion): string {
  if (version === '7') return value.startsWith('@') ? '@' + value : value;
  return value.replace(/@/g, '@@');
}
