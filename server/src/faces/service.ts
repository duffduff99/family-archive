/**
 * Facial recognition over the photos on the share.
 *
 * <DATA_DIR>/faces.sqlite holds the faces found, their face prints, and "not this person" answers.
 * It can be deleted at any time and rebuilt with "Run facial recognition". Who is in a photo is
 * only ever recorded in the GEDCOM files, and only when someone confirms it.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Crop, FaceInFile, FaceNameHint, FaceStatus, FaceSuggestion } from '../api-types.js';
import { EditError } from '../gedcom/edit.js';
import type { Library } from '../library.js';
import type { TreeStore } from '../trees.js';
import { type DetectedFace, ENGINE_VERSION, PRINT_SIZE } from './engine.js';
import { type FaceRow, type Known, knownFaces, type Match, NameFinder, personKey, type PersonKey, type PhotoFaces, STRONG, suggestMatches } from './matching.js';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS photo (
    path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, engine TEXT NOT NULL,
    width INTEGER, height INTEGER, error TEXT
  );
  CREATE TABLE IF NOT EXISTS face (
    id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL REFERENCES photo(path) ON DELETE CASCADE,
    x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, score REAL NOT NULL, print BLOB
  );
  CREATE INDEX IF NOT EXISTS face_path ON face(path);
  -- "This is not them". A point inside the face (so it survives a new scan), or -1,-1 for the whole photo.
  CREATE TABLE IF NOT EXISTS rejected (
    path TEXT NOT NULL, cx INTEGER NOT NULL, cy INTEGER NOT NULL, tree_id TEXT NOT NULL, person_id TEXT NOT NULL,
    PRIMARY KEY (path, cx, cy, tree_id, person_id)
  );`;

/** Photos that take longer than this are recorded as unreadable, so one bad file cannot block a run. */
const PHOTO_TIMEOUT_MS = 120_000;
/** The models use a few hundred MB of memory: let go of them when nothing has needed them for a while. */
const IDLE_MS = 3 * 60_000;

interface Photo {
  width: number;
  height: number;
  faces: FaceRow[];
}
interface Analysis {
  known: Known;
  matches: Match[];
  photos: Map<string, PhotoFaces>;
}

/** The archive or the models are not usable; as opposed to one photo that cannot be read. */
class FatalError extends Error {}

export class FaceService {
  private db: Database.Database;
  private photos = new Map<string, Photo>();
  private faceById = new Map<number, FaceRow>();
  private rejected = new Map<string, { cx: number; cy: number; person: PersonKey }[]>();
  /** For each reference face: how similar every other face is, by face id. Filled as needed (NaN = not yet). */
  private similar = new Map<number, Float32Array>();
  private analysis: Analysis | null = null;
  private run: { done: number; total: number; stop: boolean } | null = null;
  private lastError: string | null = null;
  private engine: EngineClient;
  private closed = false;

  constructor(file: string, private modelsDir: string, private library: Library, private trees: TreeStore, private log: (msg: string) => void = () => {}) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('secure_delete = ON');
    this.db.exec(SCHEMA);
    this.engine = new EngineClient(modelsDir);
    this.loadFromDb();
  }

  /** Call when trees, links or the list of files changed. */
  invalidate(): void {
    this.analysis = null;
  }

  status(): FaceStatus {
    let photos = 0;
    let waiting = 0;
    for (const e of this.library.images()) {
      photos++;
      if (!this.isCurrent(e)) waiting++;
    }
    let faces = 0;
    for (const p of this.photos.values()) faces += p.faces.length;
    const unreadable = (this.db.prepare('SELECT count(*) AS n FROM photo WHERE error IS NOT NULL').get() as { n: number }).n;
    return {
      available: existsSync(this.modelsDir),
      running: this.run ? { done: this.run.done, total: this.run.total } : null,
      photos,
      waiting,
      faces,
      unreadable,
      error: this.lastError,
    };
  }

  /** Look for faces in every photo that is new or changed since the last run. Returns at once. */
  start(): void {
    if (this.run) return;
    if (!this.library.available) throw new EditError('The archive share is not available right now.', 503);
    const queue = [...this.library.images()].filter((e) => !this.isCurrent(e)).map((e) => e.path);
    this.forgetMissing();
    this.lastError = null;
    this.run = { done: 0, total: queue.length, stop: false };
    void this.work(queue, this.run);
  }

  stop(): void {
    if (this.run) this.run.stop = true;
  }

  private async work(queue: string[], run: { done: number; stop: boolean }): Promise<void> {
    const started = Date.now();
    try {
      for (const path of queue) {
        if (run.stop || this.closed) break;
        await this.scan(path);
        run.done++;
      }
      this.log(`Facial recognition: looked at ${run.done} photos in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (e) {
      this.lastError = (e as Error).message;
      this.log(`Facial recognition stopped: ${this.lastError}`);
    } finally {
      this.run = null;
    }
  }

  private async scan(path: string): Promise<void> {
    let abs: string;
    let st;
    try {
      abs = this.library.resolveSafe(path);
      st = statSync(abs);
    } catch {
      // Gone since the last look at the share. If the whole share is gone, stop instead of skipping everything.
      if (!this.library.available) throw new FatalError('The archive share became unavailable.');
      return;
    }
    let result: { width: number; height: number; faces: DetectedFace[] } | null = null;
    let error: string | null = null;
    try {
      result = await this.engine.analyze(abs);
    } catch (e) {
      if (e instanceof FatalError || this.closed) throw e;
      if (!existsSync(abs)) throw new FatalError('The archive share became unavailable.');
      error = (e as Error).message.slice(0, 300);
      this.log(`Facial recognition could not read ${path}: ${error}`);
    }
    if (this.closed) return;
    const rows: FaceRow[] = [];
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM photo WHERE path = ?').run(path);
      this.db
        .prepare('INSERT INTO photo (path, size, mtime_ms, engine, width, height, error) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(path, st.size, Math.round(st.mtimeMs), ENGINE_VERSION, result?.width ?? null, result?.height ?? null, error);
      const insert = this.db.prepare('INSERT INTO face (path, x, y, w, h, score, print) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const f of result?.faces ?? []) {
        const blob = f.print ? Buffer.from(f.print.buffer, f.print.byteOffset, f.print.byteLength) : null;
        const id = Number(insert.run(path, f.box.left, f.box.top, f.box.width, f.box.height, f.score, blob).lastInsertRowid);
        rows.push({ id, path, box: f.box, print: f.print });
      }
    })();
    this.forget(path);
    this.photos.set(path, { width: result?.width ?? 0, height: result?.height ?? 0, faces: rows });
    this.current.set(path, `${st.size}:${Math.round(st.mtimeMs)}:${ENGINE_VERSION}`);
    for (const r of rows) this.faceById.set(r.id, r);
    this.invalidate();
  }

  // ------------------------------------------------------------------ results

  suggestions(): FaceSuggestion[] {
    const out: FaceSuggestion[] = [];
    for (const m of this.analyze().matches) {
      const s = this.describe(m);
      if (s) out.push(s);
    }
    return out;
  }

  /**
   * Photos that probably show someone, where a person has to point out which face is theirs: they are
   * linked to the photo without a face tag, or the file name contains their name.
   */
  nameHints(): FaceNameHint[] {
    const { photos, known, matches } = this.analyze();
    const finder = new NameFinder<PersonKey>();
    for (const t of this.trees.list()) {
      for (const pid of t.index.persons.keys()) {
        const p = t.index.summary(pid);
        if (p) finder.add(p.given, p.surname, personKey(t.id, pid));
      }
    }
    const suggested = new Set(matches.map((m) => `${m.face.path}\u0000${m.person}`));
    const out: FaceNameHint[] = [];
    for (const { path, faces, links } of photos.values()) {
      const settled = new Set(faces.flatMap((f) => (known.byFace.get(f.id) ?? []).map((l) => personKey(l.treeId, l.personId))));
      const reasons = new Map<PersonKey, 'linked' | 'filename'>();
      if (faces.length) for (const l of links) if (!l.crop) reasons.set(personKey(l.treeId, l.personId), 'linked');
      for (const l of links) if (l.crop) settled.add(personKey(l.treeId, l.personId));
      const linkedKeys = new Set(links.map((l) => personKey(l.treeId, l.personId)));
      for (const namesakes of finder.find(path.split('/').pop()!)) {
        // A father and son can share a name: once one of them is linked, the file name is explained.
        const trees = new Set(namesakes.filter((k) => linkedKeys.has(k)).map((k) => k.split('\u0000')[0]));
        for (const key of namesakes) if (!trees.has(key.split('\u0000')[0])) reasons.set(key, 'filename');
      }
      for (const [key, reason] of reasons) {
        if (settled.has(key) || suggested.has(`${path}\u0000${key}`)) continue;
        if (this.rejected.get(path)?.some((r) => r.cx === -1 && r.person === key)) continue;
        const who = this.person(key);
        if (!who) continue;
        const free = faces.filter((f) => !(known.byFace.get(f.id) ?? []).some((l) => l.treeId === who.treeId));
        if (reason === 'linked' && !free.length) continue;
        out.push({ path, reason, ...who, faces: free.map((f) => ({ faceId: f.id, crop: this.portrait(f) })) });
      }
    }
    return out.sort((a, b) => a.personName.localeCompare(b.personName) || a.path.localeCompare(b.path));
  }

  /** The faces in one photo, looking at it now if that has not been done. */
  async facesIn(path: string): Promise<FaceInFile[]> {
    const entry = this.library.entry(path);
    if (!entry || entry.kind !== 'image') throw new EditError('File not found on the archive share.', 404);
    if (!this.isCurrent(entry)) {
      try {
        await this.scan(entry.path);
      } catch (e) {
        throw new EditError((e as Error).message, 503);
      }
      const row = this.db.prepare('SELECT error FROM photo WHERE path = ?').get(entry.path) as { error: string | null } | undefined;
      if (row?.error) throw new EditError('This photo could not be read.', 422);
    }
    const { known, matches } = this.analyze();
    return (this.photos.get(entry.path)?.faces ?? []).map((f) => ({
      faceId: f.id,
      crop: this.portrait(f),
      tagged: (known.byFace.get(f.id) ?? []).some((l) => l.crop),
      guesses: matches.filter((m) => m.face.id === f.id).map((m) => this.describe(m)).filter((s) => s !== null),
    }));
  }

  /** Path and tag rectangle for a face, for saving in the tree. */
  tagFor(faceId: number): { path: string; crop: Crop } {
    const f = this.faceById.get(faceId);
    if (!f) throw new EditError('That face is no longer known, because the photo was scanned again. Please reload the page.', 409);
    return { path: f.path, crop: this.portrait(f) };
  }

  /** Remember that a face (or, without a face, anyone in the photo) is not this person. */
  reject(items: { faceId?: number; path?: string; treeId: string; personId: string }[]): void {
    const insert = this.db.prepare('INSERT OR IGNORE INTO rejected (path, cx, cy, tree_id, person_id) VALUES (?, ?, ?, ?, ?)');
    this.db.transaction(() => {
      for (const i of items) {
        const f = i.faceId === undefined ? undefined : this.faceById.get(i.faceId);
        const path = f?.path ?? i.path;
        if (!path) continue;
        const cx = f ? Math.round(f.box.left + f.box.width / 2) : -1;
        const cy = f ? Math.round(f.box.top + f.box.height / 2) : -1;
        insert.run(path, cx, cy, i.treeId, i.personId);
        this.rejected.set(path, [...(this.rejected.get(path) ?? []), { cx, cy, person: personKey(i.treeId, i.personId) }]);
      }
    })();
    this.invalidate();
  }

  /** Delete every face, face print and answer. Face tags in the trees stay. */
  async clear(): Promise<void> {
    if (this.run) throw new EditError('Facial recognition is running. Stop it first.', 409);
    this.db.exec('DELETE FROM face; DELETE FROM photo; DELETE FROM rejected;');
    this.db.exec('VACUUM');
    this.db.pragma('wal_checkpoint(TRUNCATE)');
    this.loadFromDb();
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stop();
    await this.engine.close();
    this.db.close();
  }

  // ----------------------------------------------------------------- internals

  /** size:mtime:engine for each photo looked at, to notice new and changed files. */
  private current = new Map<string, string>();

  private isCurrent(e: { path: string; size: number; mtimeMs: number }): boolean {
    return this.current.get(e.path) === `${e.size}:${Math.round(e.mtimeMs)}:${ENGINE_VERSION}`;
  }

  private loadFromDb(): void {
    this.photos.clear();
    this.faceById.clear();
    this.rejected.clear();
    this.similar.clear();
    this.current.clear();
    type P = { path: string; size: number; mtime_ms: number; engine: string; width: number | null; height: number | null };
    type F = { id: number; path: string; x: number; y: number; w: number; h: number; print: Buffer | null };
    type R = { path: string; cx: number; cy: number; tree_id: string; person_id: string };
    for (const p of this.db.prepare('SELECT * FROM photo').all() as P[]) {
      this.photos.set(p.path, { width: p.width ?? 0, height: p.height ?? 0, faces: [] });
      this.current.set(p.path, `${p.size}:${p.mtime_ms}:${p.engine}`);
      // Face prints from another engine version cannot be compared with new ones.
      if (p.engine !== ENGINE_VERSION) this.photos.delete(p.path);
    }
    for (const f of this.db.prepare('SELECT * FROM face').all() as F[]) {
      const photo = this.photos.get(f.path);
      if (!photo) continue;
      const print = f.print?.length === PRINT_SIZE * 4 ? new Float32Array(new Uint8Array(f.print).buffer) : null;
      const row: FaceRow = { id: f.id, path: f.path, box: { left: f.x, top: f.y, width: f.w, height: f.h }, print };
      photo.faces.push(row);
      this.faceById.set(f.id, row);
    }
    for (const r of this.db.prepare('SELECT * FROM rejected').all() as R[]) {
      this.rejected.set(r.path, [...(this.rejected.get(r.path) ?? []), { cx: r.cx, cy: r.cy, person: personKey(r.tree_id, r.person_id) }]);
    }
    this.invalidate();
  }

  private forget(path: string): void {
    for (const f of this.photos.get(path)?.faces ?? []) {
      this.faceById.delete(f.id);
      this.similar.delete(f.id);
    }
    this.photos.delete(path);
    this.current.delete(path);
  }

  /** Drop faces of photos that are no longer on the share. */
  private forgetMissing(): void {
    if (!this.library.scannedAt || this.library.lastError || ![...this.library.images()].length) return;
    const del = this.db.prepare('DELETE FROM photo WHERE path = ?');
    for (const path of [...this.current.keys()]) {
      if (this.library.has(path)) continue;
      del.run(path);
      this.forget(path);
    }
    this.invalidate();
  }

  private analyze(): Analysis {
    if (this.analysis) return this.analysis;
    const photos = new Map<string, PhotoFaces>();
    for (const [path, p] of this.photos) {
      if (this.library.has(path)) photos.set(path, { path, faces: p.faces, links: this.library.linksFor(path) });
    }
    const known = knownFaces(photos.values());
    const matches = suggestMatches(
      photos.values(),
      known,
      (a, b) => this.similarity(a, b),
      (face, person) => !!this.rejected.get(face.path)?.some((r) => r.person === person && inside(r, face.box)),
    );
    return (this.analysis = { known, matches, photos });
  }

  private similarity(faceId: number, referenceId: number): number {
    let row = this.similar.get(referenceId);
    if (!row || faceId >= row.length) {
      const larger = new Float32Array(Math.ceil((faceId + 1) * 1.25)).fill(NaN);
      if (row) larger.set(row);
      this.similar.set(referenceId, (row = larger));
    }
    let s = row[faceId];
    if (Number.isNaN(s)) {
      const a = this.faceById.get(faceId)?.print;
      const b = this.faceById.get(referenceId)?.print;
      s = 0;
      if (a && b) for (let i = 0; i < PRINT_SIZE; i++) s += a[i] * b[i];
      row[faceId] = s;
    }
    return s;
  }

  private person(key: PersonKey) {
    const [treeId, personId] = key.split('\u0000');
    const tree = this.trees.list().find((t) => t.id === treeId);
    const p = tree?.index.summary(personId);
    if (!tree || !p) return null;
    return { treeId, treeName: tree.meta.name, personId, personName: p.name, personPhoto: p.photo };
  }

  private describe(m: Match): FaceSuggestion | null {
    const who = this.person(m.person);
    if (!who) return null;
    return { faceId: m.face.id, path: m.face.path, crop: this.portrait(m.face), score: Math.round(m.score * 100) / 100, strong: m.score >= STRONG, linked: m.linked, ...who };
  }

  /** The face with some room around it: this is what gets saved as the tag and used as profile picture. */
  private portrait(f: FaceRow): Crop {
    const p = this.photos.get(f.path)!;
    return expandToPortrait(f.box, p.width, p.height);
  }
}

function inside(r: { cx: number; cy: number }, b: Crop): boolean {
  return r.cx >= b.left && r.cy >= b.top && r.cx <= b.left + b.width && r.cy <= b.top + b.height;
}

export function expandToPortrait(b: Crop, maxW: number, maxH: number): Crop {
  const size = Math.max(b.width, b.height) * 1.6;
  const left = Math.max(0, Math.round(b.left + b.width / 2 - size / 2));
  const top = Math.max(0, Math.round(b.top + b.height * 0.52 - size / 2));
  return { left, top, width: Math.max(1, Math.min(Math.round(size), maxW - left)), height: Math.max(1, Math.min(Math.round(size), maxH - top)) };
}

/** Talks to the worker thread. Starts it when first needed and stops it when idle. */
class EngineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (r: { width: number; height: number; faces: DetectedFace[] }) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private idle: NodeJS.Timeout | null = null;

  constructor(private modelsDir: string) {}

  analyze(file: string): Promise<{ width: number; height: number; faces: DetectedFace[] }> {
    if (this.idle) clearTimeout(this.idle);
    const worker = (this.worker ??= this.startWorker());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('Took too long.')), PHOTO_TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      worker.postMessage({ id, file });
    });
  }

  private startWorker(): Worker {
    // In development and tests this file is TypeScript, which the worker needs tsx to load.
    const ts = import.meta.filename.endsWith('.ts');
    const worker = new Worker(new URL(ts ? './worker.ts' : './worker.js', import.meta.url), {
      workerData: { modelsDir: this.modelsDir, threads: Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))) },
      ...(ts ? { execArgv: ['--import', 'tsx'] } : {}),
    });
    worker.on('message', (m: { id: number; result?: { width: number; height: number; faces: DetectedFace[] }; error?: string; fatal?: string }) => {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.result) w.resolve(m.result);
      else w.reject(m.fatal ? new FatalError(m.fatal) : new Error(m.error ?? 'Unknown error'));
      if (!this.waiting.size) {
        this.idle = setTimeout(() => void this.close(), IDLE_MS);
        this.idle.unref();
      }
    });
    worker.on('error', (e) => {
      // Running out of memory is about one huge photo; anything else means the engine itself does not work.
      const oom = (e as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY';
      if (worker === this.worker) this.fail(oom ? new Error('Not enough memory for this photo.') : new FatalError(`The face engine failed: ${(e as Error).message}`));
    });
    worker.on('exit', () => worker === this.worker && this.fail(new FatalError('The face engine stopped unexpectedly.')));
    return worker;
  }

  private fail(e: Error): void {
    const pending = [...this.waiting.values()];
    this.waiting.clear();
    void this.close();
    for (const w of pending) {
      clearTimeout(w.timer);
      w.reject(e);
    }
  }

  async close(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    const w = this.worker;
    this.worker = null;
    for (const p of this.waiting.values()) {
      clearTimeout(p.timer);
      p.reject(new FatalError('The face engine was stopped.'));
    }
    this.waiting.clear();
    await w?.terminate();
  }
}
