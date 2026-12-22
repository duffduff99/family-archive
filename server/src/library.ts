/**
 * The archive share (mounted read-only at LIBRARY_DIR). The app only ever reads from it.
 */
import { existsSync, realpathSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { FileLink, LibraryFile, LibraryFolder, LibraryListing } from './api-types.js';
import { EditError } from './gedcom/edit.js';
import { fileKind, normalizeRelPath, type FileKind } from './gedcom/paths.js';
import type { TreeStore } from './trees.js';

/** Names that are never shown: system and NAS housekeeping files. */
const IGNORED = new Set(['Thumbs.db', 'desktop.ini', '@eaDir', '#recycle', '#snapshot', '$RECYCLE.BIN', 'System Volume Information', 'lost+found']);

interface Entry {
  path: string;
  name: string;
  dir: string;
  size: number;
  mtimeMs: number;
  kind: FileKind;
}

export type LinkFilter = 'all' | 'linked' | 'unlinked';

export class Library {
  private files = new Map<string, Entry>();
  private dirs = new Set<string>(['']);
  private links = new Map<string, FileLink[]>();
  private realRoot: string | null = null;
  scannedAt: Date | null = null;
  private scanning: Promise<void> | null = null;
  lastError: string | null = null;
  /** Called after the share has been scanned. */
  onScanned: () => void = () => {};

  constructor(readonly root: string, private trees: TreeStore, private log: (msg: string) => void = () => {}) {}

  get available(): boolean {
    return existsSync(this.root);
  }

  /** Recompute which people are linked to each file (all trees). Called after every change. */
  refreshLinks(): void {
    const all = new Map<string, FileLink[]>();
    for (const t of this.trees.list()) {
      for (const [path, links] of t.index.fileLinks(t.id, t.meta.name)) {
        const list = all.get(path) ?? [];
        list.push(...links);
        all.set(path, list);
      }
    }
    for (const list of all.values()) list.sort((a, b) => a.personName.localeCompare(b.personName));
    this.links = all;
  }

  linksFor(path: string): FileLink[] {
    return this.links.get(path) ?? [];
  }

  scan(): Promise<void> {
    this.scanning ??= this.doScan().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  private async doScan(): Promise<void> {
    const started = Date.now();
    const files = new Map<string, Entry>();
    const dirs = new Set<string>(['']);
    if (!this.available) {
      this.lastError = `The archive folder ${this.root} does not exist. Check the volume mount.`;
      this.log(this.lastError);
      this.files = files;
      this.dirs = dirs;
      return;
    }
    this.realRoot = realpathSync(this.root);
    const walk = async (rel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(rel ? join(this.root, rel) : this.root, { withFileTypes: true });
      } catch (e) {
        this.log(`Cannot read ${rel || '/'}: ${(e as Error).message}`);
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.') || IGNORED.has(e.name)) continue;
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        // Symbolic links are skipped on purpose: they could point outside the archive.
        if (e.isDirectory()) {
          dirs.add(childRel);
          await walk(childRel);
        } else if (e.isFile()) {
          try {
            const st = await stat(join(this.root, childRel));
            files.set(childRel, { path: childRel, name: e.name, dir: rel, size: st.size, mtimeMs: st.mtimeMs, kind: fileKind(e.name) });
          } catch {
            // vanished during the scan
          }
        }
      }
    };
    await walk('');
    this.files = files;
    this.dirs = dirs;
    this.scannedAt = new Date();
    this.lastError = null;
    this.onScanned();
    this.log(`Scanned archive: ${files.size} files in ${dirs.size} folders (${Date.now() - started} ms)`);
  }

  has(path: string): boolean {
    return this.files.has(normalizeRelPath(path));
  }

  *images(): Iterable<Entry> {
    for (const e of this.files.values()) if (e.kind === 'image') yield e;
  }

  entry(path: string): Entry | undefined {
    return this.files.get(normalizeRelPath(path));
  }

  /**
   * Turn a relative path from a request into an absolute path inside the archive.
   * Rejects anything that could escape the archive folder.
   */
  resolveSafe(relPath: string): string {
    const rel = normalizeRelPath(relPath ?? '');
    if (!rel || rel.split('/').some((s) => s === '..' || s.startsWith('.')) || rel.includes('\0')) {
      throw new EditError('Invalid file path.', 400);
    }
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(resolve(this.root) + sep)) throw new EditError('Invalid file path.', 400);
    if (!existsSync(abs)) throw new EditError('File not found.', 404);
    const real = realpathSync(abs);
    const realRoot = this.realRoot ?? realpathSync(this.root);
    if (!real.startsWith(realRoot + sep)) throw new EditError('Invalid file path.', 400);
    return real;
  }

  toFile(e: Entry): LibraryFile {
    return { path: e.path, name: e.name, kind: e.kind, size: e.size, mtime: new Date(e.mtimeMs).toISOString(), links: this.linksFor(e.path) };
  }

  private matchFiles(opts: ListOptions): { dir: string; recursive: boolean; filter: LinkFilter; matched: Entry[] } {
    const dir = normalizeRelPath(opts.dir ?? '');
    if (dir && !this.dirs.has(dir)) throw new EditError('Folder not found.', 404);
    const filter = opts.filter ?? 'all';
    const q = (opts.q ?? '').trim().toLowerCase();
    const recursive = !!opts.recursive || !!q;
    const match = (e: Entry) => {
      if (opts.kind && opts.kind !== 'all' && e.kind !== opts.kind) return false;
      const linked = this.links.has(e.path);
      if (filter === 'linked' && !linked) return false;
      if (filter === 'unlinked' && linked) return false;
      if (q) {
        const hay = e.path.toLowerCase();
        const names = (this.links.get(e.path) ?? []).map((l) => l.personName.toLowerCase()).join(' ');
        if (!q.split(/\s+/).every((t) => hay.includes(t) || names.includes(t))) return false;
      }
      return true;
    };
    const matched = [...this.files.values()]
      .filter((e) => (recursive ? inDir(dir, e.dir) : e.dir === dir))
      .filter(match)
      .sort((a, b) => collator.compare(a.path, b.path));
    return { dir, recursive, filter, matched };
  }

  list(opts: ListOptions & { offset?: number; limit?: number }): LibraryListing {
    const { dir, recursive, filter, matched } = this.matchFiles(opts);
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(500, Math.max(1, opts.limit ?? 200));

    let folders: LibraryFolder[] = [];
    if (!recursive) {
      const subdirs = [...this.dirs].filter((d) => d && d !== dir && (dir ? d.startsWith(dir + '/') : true) && !d.slice(dir ? dir.length + 1 : 0).includes('/'));
      folders = subdirs
        .map((d) => {
          let fileCount = 0;
          let unlinkedCount = 0;
          for (const e of this.files.values()) {
            if (e.dir === d || e.dir.startsWith(d + '/')) {
              fileCount++;
              if (!this.links.has(e.path)) unlinkedCount++;
            }
          }
          return { path: d, name: d.split('/').pop()!, fileCount, unlinkedCount };
        })
        .sort((a, b) => collator.compare(a.name, b.name));
      if (filter === 'unlinked') folders = folders.filter((f) => f.unlinkedCount > 0);
      if (filter === 'linked') folders = folders.filter((f) => f.fileCount > f.unlinkedCount);
    }

    const scope = [...this.files.values()].filter((e) => inDir(dir, e.dir));
    const linkedCount = scope.filter((e) => this.links.has(e.path)).length;
    return {
      dir,
      folders,
      files: matched.slice(offset, offset + limit).map((e) => this.toFile(e)),
      total: matched.length,
      totals: { files: scope.length, linked: linkedCount, unlinked: scope.length - linkedCount },
      scannedAt: this.scannedAt?.toISOString() ?? null,
    };
  }

  /** The next/previous file in the same listing, for stepping through files in the viewer. */
  neighbours(path: string, opts: ListOptions) {
    const { matched } = this.matchFiles(opts);
    const i = matched.findIndex((f) => f.path === path);
    if (i < 0) {
      // The file is no longer in the list (e.g. it was just linked while browsing unlinked files):
      // continue from where it would have been.
      const after = matched.findIndex((f) => collator.compare(f.path, path) > 0);
      const nextIdx = after < 0 ? -1 : after;
      const prevIdx = after < 0 ? matched.length - 1 : after - 1;
      return { prev: prevIdx >= 0 ? matched[prevIdx].path : null, next: nextIdx >= 0 ? matched[nextIdx].path : null, position: null, total: matched.length };
    }
    return {
      prev: i > 0 ? matched[i - 1].path : null,
      next: i < matched.length - 1 ? matched[i + 1].path : null,
      position: i + 1,
      total: matched.length,
    };
  }
}

export interface ListOptions {
  dir?: string;
  filter?: LinkFilter;
  kind?: FileKind | 'all';
  q?: string;
  recursive?: boolean;
}

function inDir(dir: string, fileDir: string): boolean {
  return !dir || fileDir === dir || fileDir.startsWith(dir + '/');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
