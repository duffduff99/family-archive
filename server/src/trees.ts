/**
 * Trees on disk:
 *
 *   <DATA_DIR>/trees/<tree-id>/
 *     tree.ged                  the tree (GEDCOM 7) - this is the data
 *     tree.json                 the tree's display name and home person
 *     original-import.ged       the file exactly as it was first imported
 *     history/<timestamp>.ged   copies of tree.ged taken before changes
 *
 * Every change is written straight to tree.ged (write to a temporary file, then rename, so a
 * crash can never leave a half-written tree).
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import type { HistoryEntry, ImportResult, MissingFile, TreeInfo } from './api-types.js';
import { downgradeTo551, stampHead, upgradeTo7 } from './gedcom/convert.js';
import { EditError, TreeEditor } from './gedcom/edit.js';
import { TreeIndex } from './gedcom/model.js';
import { parseGedcom } from './gedcom/parse.js';
import { fileUriToRef, pathToFileUri } from './gedcom/paths.js';
import { serializeGedcom } from './gedcom/serialize.js';
import { child, childValue, type GedcomDoc } from './gedcom/types.js';

const SNAPSHOT_EVERY_MS = 30 * 60_000;
const KEEP_SNAPSHOTS = 200;

interface TreeMeta {
  name: string;
  createdAt: string;
  homePersonId?: string;
  importedFrom?: string;
}

export class Tree {
  index: TreeIndex;
  private fileHash: string;
  updatedAt: Date;

  constructor(
    readonly id: string,
    readonly dir: string,
    public meta: TreeMeta,
    public doc: GedcomDoc,
    fileHash: string,
    updatedAt: Date,
  ) {
    this.index = new TreeIndex(doc);
    this.fileHash = fileHash;
    this.updatedAt = updatedAt;
  }

  get gedPath(): string {
    return join(this.dir, 'tree.ged');
  }

  info(): TreeInfo {
    const s = this.index.stats();
    return {
      id: this.id,
      name: this.meta.name,
      people: s.people,
      families: s.families,
      mediaLinks: s.mediaLinks,
      updatedAt: this.updatedAt.toISOString(),
      homePersonId: this.meta.homePersonId && this.index.persons.has(this.meta.homePersonId) ? this.meta.homePersonId : undefined,
    };
  }

  /** Run a change and save it. If the change throws, the tree is reloaded from disk untouched. */
  edit<T>(fn: (editor: TreeEditor) => T): T {
    this.assertUnchangedOnDisk();
    let result: T;
    try {
      result = fn(new TreeEditor(this.doc));
    } catch (e) {
      this.reload();
      throw e;
    }
    this.save();
    return result;
  }

  save(): void {
    this.snapshotIfDue();
    stampHead(this.doc, '7');
    const text = serializeGedcom(this.doc, '7');
    atomicWrite(this.gedPath, text);
    this.fileHash = sha1(text);
    this.updatedAt = new Date();
    this.index = new TreeIndex(this.doc);
  }

  reload(): void {
    const text = readFileSync(this.gedPath, 'utf8');
    this.doc = parseGedcom(text).doc;
    this.fileHash = sha1(text);
    this.index = new TreeIndex(this.doc);
  }

  /** Safety net: if someone changed tree.ged by hand while the app was running, do not overwrite it. */
  private assertUnchangedOnDisk(): void {
    const text = readFileSync(this.gedPath, 'utf8');
    if (sha1(text) !== this.fileHash) {
      this.reload();
      throw new EditError('The tree file was changed outside the app, so it was reloaded. Please make your change again.', 409);
    }
  }

  private snapshotIfDue(): void {
    const hist = join(this.dir, 'history');
    mkdirSync(hist, { recursive: true });
    const snaps = listSnapshots(hist);
    const last = snaps[snaps.length - 1];
    if (last && Date.now() - statSync(join(hist, last)).mtimeMs < SNAPSHOT_EVERY_MS) return;
    if (!existsSync(this.gedPath)) return;
    copyFileSync(this.gedPath, join(hist, `${timestamp()}.ged`));
    for (const old of listSnapshots(hist).slice(0, -KEEP_SNAPSHOTS)) unlinkSync(join(hist, old));
  }

  saveMeta(): void {
    atomicWrite(join(this.dir, 'tree.json'), JSON.stringify(this.meta, null, 2) + '\n');
  }

  history(): HistoryEntry[] {
    const out: HistoryEntry[] = [];
    const orig = join(this.dir, 'original-import.ged');
    if (existsSync(orig)) {
      const st = statSync(orig);
      out.push({ file: 'original-import.ged', createdAt: st.mtime.toISOString(), size: st.size, kind: 'original-import' });
    }
    const hist = join(this.dir, 'history');
    for (const f of existsSync(hist) ? listSnapshots(hist).reverse() : []) {
      const st = statSync(join(hist, f));
      out.push({ file: f, createdAt: st.mtime.toISOString(), size: st.size, kind: 'snapshot' });
    }
    return out;
  }

  historyFilePath(file: string): string {
    if (file === 'original-import.ged') return join(this.dir, file);
    if (!/^[0-9TZ-]+\.ged$/.test(file)) throw new EditError('Unknown history file.', 404);
    const p = join(this.dir, 'history', file);
    if (!existsSync(p)) throw new EditError('Unknown history file.', 404);
    return p;
  }

  /** Replace the current tree with a history copy (the current state is snapshotted first). */
  restore(file: string): void {
    const p = this.historyFilePath(file);
    const parsed = parseGedcom(readFileSync(p));
    if (parsed.version !== '7') upgradeTo7(parsed.doc, parsed.warnings);
    const hist = join(this.dir, 'history');
    mkdirSync(hist, { recursive: true });
    copyFileSync(this.gedPath, join(hist, `${timestamp()}.ged`));
    this.doc = parsed.doc;
    this.save();
  }

  exportGedcom(version: '7' | '5.5.1'): string {
    if (version === '7') return readFileSync(this.gedPath, 'utf8');
    return serializeGedcom(downgradeTo551(this.doc), '5.5.1');
  }

  missingFiles(exists: (p: string) => boolean): MissingFile[] {
    const out: MissingFile[] = [];
    for (const [id, m] of this.index.media) {
      const file = childValue(m, 'FILE');
      if (!file) continue;
      const ref = fileUriToRef(file);
      if (ref.kind === 'external') continue;
      if (ref.kind === 'local' && exists(ref.path)) continue;
      const people = (this.index.mediaPeople.get(id) ?? []).map((r) => ({ id: r.personId, name: this.index.summary(r.personId)?.name ?? r.personId }));
      out.push({ treeId: this.id, treeName: this.meta.name, mediaId: id, path: ref.path, people });
    }
    return out;
  }

  /** Point a media record at a different file on the share (e.g. after a file was moved). */
  relinkMedia(mediaId: string, newPath: string): void {
    this.edit(() => {
      const m = this.index.media.get(mediaId);
      const file = m ? child(m, 'FILE') : undefined;
      if (!file) throw new EditError('Media record not found.', 404);
      file.value = pathToFileUri(newPath);
    });
  }
}

export class TreeStore {
  private trees = new Map<string, Tree>();
  private readonly root: string;
  /** Called after any tree changes, so dependent caches (file links) can refresh. */
  onChange: () => void = () => {};

  constructor(dataDir: string, private log: (msg: string) => void = () => {}) {
    this.root = join(dataDir, 'trees');
    mkdirSync(this.root, { recursive: true });
  }

  loadAll(): void {
    this.trees.clear();
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(this.root, entry.name);
      const ged = join(dir, 'tree.ged');
      if (!existsSync(ged)) continue;
      try {
        const text = readFileSync(ged, 'utf8');
        const parsed = parseGedcom(text);
        if (parsed.version !== '7') {
          // A GEDCOM 5.5.1 file was dropped in by hand: convert it (keeping the original).
          copyFileSync(ged, join(dir, `pre-conversion-${timestamp()}.ged`));
          upgradeTo7(parsed.doc, parsed.warnings);
        }
        const meta = readMeta(dir, entry.name);
        const tree = new Tree(entry.name, dir, meta, parsed.doc, sha1(text), statSync(ged).mtime);
        if (parsed.version !== '7') tree.save();
        this.trees.set(entry.name, tree);
        for (const w of parsed.warnings) this.log(`Tree "${meta.name}": ${w}`);
      } catch (e) {
        this.log(`Could not load tree in ${dir}: ${(e as Error).message}`);
      }
    }
    this.onChange();
  }

  list(): Tree[] {
    return [...this.trees.values()].sort((a, b) => a.meta.name.localeCompare(b.meta.name));
  }

  get(id: string): Tree {
    const t = this.trees.get(id);
    if (!t) throw new EditError('Tree not found.', 404);
    return t;
  }

  create(name: string): Tree {
    const doc: GedcomDoc = { head: { tag: 'HEAD', children: [] }, records: [] };
    return this.add(name, doc);
  }

  import(name: string, bytes: Uint8Array, fileName: string): ImportResult {
    const parsed = parseGedcom(bytes);
    if (!parsed.doc.records.some((r) => r.tag === 'INDI')) {
      throw new EditError('That file does not contain any people. Is it a GEDCOM (.ged) file?');
    }
    if (parsed.version !== '7') upgradeTo7(parsed.doc, parsed.warnings);
    const tree = this.add(name, parsed.doc, fileName);
    writeFileSync(join(tree.dir, 'original-import.ged'), bytes);
    let localFiles = 0;
    let externalFiles = 0;
    for (const m of tree.index.media.values()) {
      const f = childValue(m, 'FILE');
      if (!f) continue;
      if (fileUriToRef(f).kind === 'local') localFiles++;
      else externalFiles++;
    }
    if (externalFiles) {
      parsed.warnings.push(
        `${externalFiles} media items point to files that are not on your archive share (for example photos stored on Ancestry's servers). They are kept in the tree but cannot be shown.`,
      );
    }
    const s = tree.index.stats();
    return { tree: tree.info(), warnings: parsed.warnings, stats: { people: s.people, families: s.families, media: tree.index.media.size, localFiles, externalFiles } };
  }

  private add(name: string, doc: GedcomDoc, importedFrom?: string): Tree {
    const clean = name.trim().slice(0, 100);
    if (!clean) throw new EditError('Please give the tree a name.');
    const id = `${slug(clean)}-${randomBytes(2).toString('hex')}`;
    const dir = join(this.root, id);
    mkdirSync(join(dir, 'history'), { recursive: true });
    const meta: TreeMeta = { name: clean, createdAt: new Date().toISOString() };
    if (importedFrom) meta.importedFrom = importedFrom;
    // Default home person: the first person in the file (Ancestry puts the tree's owner first).
    const firstPerson = doc.records.find((r) => r.tag === 'INDI')?.xref;
    if (firstPerson) meta.homePersonId = firstPerson;
    stampHead(doc, '7');
    const text = serializeGedcom(doc, '7');
    atomicWrite(join(dir, 'tree.ged'), text);
    const tree = new Tree(id, dir, meta, doc, sha1(text), new Date());
    tree.saveMeta();
    this.trees.set(id, tree);
    this.onChange();
    return tree;
  }

  rename(id: string, name: string): void {
    const t = this.get(id);
    const clean = name.trim().slice(0, 100);
    if (!clean) throw new EditError('Please give the tree a name.');
    t.meta.name = clean;
    t.saveMeta();
    this.onChange();
  }

  setHomePerson(id: string, personId: string): void {
    const t = this.get(id);
    if (!t.index.persons.has(personId)) throw new EditError('Person not found.', 404);
    t.meta.homePersonId = personId;
    t.saveMeta();
  }

  /** Trees are never deleted outright: the folder moves to <DATA_DIR>/trash. */
  remove(id: string): void {
    const t = this.get(id);
    const trash = join(this.root, '..', 'trash');
    mkdirSync(trash, { recursive: true });
    renameSync(t.dir, join(trash, `${id}-${timestamp()}`));
    this.trees.delete(id);
    this.onChange();
  }

  edit<T>(id: string, fn: (editor: TreeEditor) => T): T {
    const result = this.get(id).edit(fn);
    this.onChange();
    return result;
  }
}

// ---------------------------------------------------------------------------

function readMeta(dir: string, id: string): TreeMeta {
  try {
    const m = JSON.parse(readFileSync(join(dir, 'tree.json'), 'utf8')) as TreeMeta;
    if (m.name) return m;
  } catch {
    // fall through
  }
  return { name: id, createdAt: new Date().toISOString() };
}

function listSnapshots(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /^[0-9TZ-]+\.ged$/.test(f))
    .sort();
}

export function atomicWrite(path: string, content: string | Uint8Array): void {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function sha1(s: string): string {
  return createHash('sha1').update(s).digest('hex');
}

export function timestamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
}

function slug(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'tree'
  );
}
