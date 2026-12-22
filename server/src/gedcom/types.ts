/**
 * In-memory representation of a GEDCOM file.
 *
 * The app keeps the whole GEDCOM structure tree in memory and edits it in place.
 * Anything the app does not understand (vendor tags like _APID, sources, repositories,
 * notes...) is kept untouched, so a save never silently drops information.
 */

export interface GNode {
  /** Tag, e.g. "INDI", "NAME", "BIRT", "_APID". */
  tag: string;
  /** Cross-reference id of a level-0 record, without the @ signs (e.g. "I1"). */
  xref?: string;
  /** Text payload (already unescaped, multi-line values joined with "\n"). */
  value?: string;
  /** Pointer payload, without the @ signs (e.g. "F3"). Mutually exclusive with value. */
  pointer?: string;
  children: GNode[];
}

export interface GedcomDoc {
  /** The HEAD record. */
  head: GNode;
  /** All level-0 records except HEAD and TRLR, in file order. */
  records: GNode[];
}

export type GedcomVersion = '7' | '5.5.1';

export interface ParseResult {
  doc: GedcomDoc;
  /** Version declared in the file's header ("5.5.1" is used for every pre-7 file). */
  version: GedcomVersion;
  warnings: string[];
}

export const VOID = 'VOID';

export function node(tag: string, value?: string, children: GNode[] = []): GNode {
  const n: GNode = { tag, children };
  if (value !== undefined && value !== '') n.value = value;
  return n;
}

export function pointerNode(tag: string, pointer: string, children: GNode[] = []): GNode {
  return { tag, pointer, children };
}

export function child(n: GNode | undefined, tag: string): GNode | undefined {
  return n?.children.find((c) => c.tag === tag);
}

export function childrenOf(n: GNode | undefined, tag: string): GNode[] {
  return n ? n.children.filter((c) => c.tag === tag) : [];
}

export function childValue(n: GNode | undefined, tag: string): string | undefined {
  return child(n, tag)?.value;
}

/** Depth-first walk. The callback may return false to skip a node's children. */
export function walk(n: GNode, fn: (n: GNode, parent: GNode | null) => boolean | void, parent: GNode | null = null): void {
  if (fn(n, parent) === false) return;
  for (const c of n.children) walk(c, fn, n);
}
