import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FaceNameHint, FaceStatus, FaceSuggestion, FileLink } from '../src/api-types.js';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { type FaceRow, faceInCrop, knownFaces, NameFinder, nameWords, personKey, type PhotoFaces, suggestMatches } from '../src/faces/matching.js';
import { expandToPortrait } from '../src/faces/service.js';

const link = (personId: string, crop?: FileLink['crop'], treeId = 't1'): FileLink => ({ treeId, treeName: treeId, mediaId: 'M', personId, personName: personId, lifespan: '', crop });
const face = (id: number, path: string, left = 100, print = true): FaceRow => ({ id, path, box: { left, top: 100, width: 50, height: 50 }, print: print ? new Float32Array(1) : null });
const tag = (left = 85) => ({ left, top: 85, width: 80, height: 80 });

describe('face matching', () => {
  const run = (photos: PhotoFaces[], sim: Record<string, number>, rejected: string[] = []) =>
    suggestMatches(photos, knownFaces(photos), (a, b) => sim[`${a}-${b}`] ?? 0, (f, p) => rejected.includes(`${f.id}:${p}`)).map((m) => [m.face.id, m.person.split('\u0000')[1], m.score]);

  it('learns from face tags, and from single-face photos linked to one person', () => {
    const known = knownFaces([
      { path: 'a', faces: [face(1, 'a', 100), face(2, 'a', 300)], links: [link('Mary', tag(285)), link('Tom')] },
      { path: 'b', faces: [face(3, 'b')], links: [link('Tom')] },
      { path: 'c', faces: [face(4, 'c')], links: [link('Tom'), link('Ann')] }, // whose face? unknown
    ]);
    expect(known.references.get(personKey('t1', 'Mary'))).toEqual([2]);
    expect(known.references.get(personKey('t1', 'Tom'))).toEqual([3]);
    expect(known.references.has(personKey('t1', 'Ann'))).toBe(false);
  });

  it('suggests each person once per photo, and the best person for each face', () => {
    const photos: PhotoFaces[] = [
      { path: 'm', faces: [face(1, 'm')], links: [link('Mary', tag())] },
      { path: 't', faces: [face(2, 't')], links: [link('Tom', tag())] },
      { path: 'group', faces: [face(3, 'group', 100), face(4, 'group', 300)], links: [] },
    ];
    expect(run(photos, { '3-1': 0.8, '3-2': 0.6, '4-1': 0.7, '4-2': 0.5 })).toEqual([[3, 'Mary', 0.8], [4, 'Tom', 0.5]]);
    // After "not Mary", the next best person is offered.
    expect(run(photos, { '3-1': 0.8, '3-2': 0.6 }, [`3:${personKey('t1', 'Mary')}`])).toEqual([[3, 'Tom', 0.6]]);
    expect(run(photos, { '3-1': 0.39 })).toEqual([]);
  });

  it('does not suggest someone already tagged in the photo, or for an already tagged face', () => {
    const photos: PhotoFaces[] = [
      { path: 'm', faces: [face(1, 'm')], links: [link('Mary', tag())] },
      { path: 'g', faces: [face(3, 'g', 100), face(4, 'g', 300)], links: [link('Mary', tag())] },
      { path: 'h', faces: [face(5, 'h')], links: [link('Tom', tag())] },
    ];
    expect(run(photos, { '4-1': 0.9, '4-3': 0.9, '5-1': 0.9 })).toEqual([]);
  });

  it('keeps trees apart: the same face can be matched in each tree', () => {
    const photos: PhotoFaces[] = [
      { path: 'm', faces: [face(1, 'm')], links: [link('Mary', tag()), link('Mary2', tag(), 't2')] },
      { path: 'g', faces: [face(2, 'g')], links: [link('Mary', tag())] },
    ];
    expect(run(photos, { '2-1': 0.9 })).toEqual([[2, 'Mary2', 0.9]]);
  });

  it('picks the right face inside a loose hand-drawn tag', () => {
    const faces = [face(1, 'a', 100), face(2, 'a', 170)];
    expect(faceInCrop(faces, { left: 140, top: 60, width: 120, height: 130 })?.id).toBe(2);
    expect(faceInCrop(faces, { left: 400, top: 60, width: 120, height: 130 })).toBeUndefined();
  });

  it('finds names in file names', () => {
    expect(nameWords('MaryBrennan_1930 (2)')).toEqual(['mary', 'brennan']);
    const f = new NameFinder<string>();
    f.add('Mary Ellen', 'Brennan', 'mary');
    f.add('John', 'Hartley', 'john sr');
    f.add('John', 'Hartley', 'john jr');
    f.add('Luís', 'de la Cruz', 'luis');
    expect(f.find('mary-brennan-1930.jpg')).toEqual([['mary']]);
    expect(f.find('Hartley, John.png')).toEqual([['john sr', 'john jr']]);
    expect(f.find('Luis De La Cruz.jpg')).toEqual([['luis']]);
    expect(f.find('brennan sisters.jpg')).toEqual([]);
    expect(f.find('Maryland Brennan.jpg')).toEqual([]);
  });

  it('keeps portraits inside the photo', () => {
    expect(expandToPortrait({ left: 0, top: 0, width: 50, height: 50 }, 60, 60)).toEqual({ left: 0, top: 0, width: 60, height: 60 });
  });
});

describe('facial recognition end to end', () => {
  let app: FastifyInstance;
  let ctx: AppContext;
  let dataDir: string;
  let lib: string;
  let cookie = '';
  let tree = '';
  let jane = '';

  const req = async (method: string, url: string, body?: unknown, as = cookie) =>
    app.inject({ method: method as 'GET', url, headers: { 'x-requested-with': 'family-archive', cookie: as }, ...(body !== undefined ? { payload: body as object } : {}) });
  const run = async (): Promise<FaceStatus> => {
    expect((await req('POST', '/api/faces/run')).statusCode).toBe(200);
    for (;;) {
      const s = (await req('GET', '/api/faces/status')).json() as FaceStatus;
      if (!s.running) return s;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const suggestions = async () => (await req('GET', '/api/faces/suggestions')).json() as { suggestions: FaceSuggestion[]; hints: FaceNameHint[] };

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'fa-faces-'));
    lib = mkdtempSync(join(tmpdir(), 'fa-faces-lib-'));
    mkdirSync(join(lib, 'Album'));
    const portrait = join(import.meta.dirname, 'fixtures/portrait.jpg');
    await sharp(portrait).toFile(join(lib, 'Jane Doe.jpg'));
    // The "old print": small, mirrored, grey and soft, somewhere on a larger page.
    const old = await sharp(portrait).resize(300).flop().greyscale().blur(0.8).linear(0.8, 25).toBuffer();
    await sharp({ create: { width: 1500, height: 1100, channels: 3, background: '#cfc8b8' } }).composite([{ input: old, left: 900, top: 300 }]).jpeg().toFile(join(lib, 'Album/page 7.jpg'));
    // Stored sideways with an EXIF rotation flag, as phones and scanners do.
    await sharp(await sharp(portrait).rotate(-90).toBuffer()).withMetadata({ orientation: 6 }).jpeg().toFile(join(lib, 'Album/sideways.jpg'));
    await sharp({ create: { width: 400, height: 300, channels: 3, background: '#88aacc' } }).jpeg().toFile(join(lib, 'Album/barn.jpg'));
    writeFileSync(join(lib, 'Album/broken.jpg'), 'not an image');

    const config = loadConfig({ DATA_DIR: dataDir, LIBRARY_DIR: lib, LOG_LEVEL: 'silent', WEB_DIR: join(dataDir, 'no-web'), RESCAN_MINUTES: '0' });
    ({ app, ctx } = await buildApp(config));
    const setup = await req('POST', '/api/setup', { code: ctx.setupToken, username: 'admin', displayName: 'A', password: 'correct horse battery' });
    cookie = String([setup.headers['set-cookie']].flat()[0]).split(';')[0];
    tree = (await req('POST', '/api/trees', { name: 'Test' })).json().tree.id;
    jane = (await req('POST', `/api/trees/${tree}/people`, { person: { given: 'Jane', surname: 'Doe' } })).json().id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(lib, { recursive: true, force: true });
  });

  it('scans every photo once, surviving unreadable files', async () => {
    const s = await run();
    expect(s).toMatchObject({ photos: 5, waiting: 0, faces: 3, unreadable: 1, error: null });
    expect(await run()).toMatchObject({ faces: 3 });
  }, 60_000);

  it('uses the file name to ask whose face it is, then finds the person elsewhere', async () => {
    const before = await suggestions();
    expect(before.suggestions).toEqual([]);
    expect(before.hints).toMatchObject([{ path: 'Jane Doe.jpg', reason: 'filename', personId: jane }]);
    expect(before.hints[0].faces).toHaveLength(1);

    const yes = await req('POST', '/api/faces/confirm', { items: [{ faceId: before.hints[0].faces[0].faceId, treeId: tree, personId: jane }] });
    expect(yes.statusCode).toBe(200);
    const after = await suggestions();
    expect(after.hints).toEqual([]);
    expect(after.suggestions.map((x) => x.path).sort()).toEqual(['Album/page 7.jpg', 'Album/sideways.jpg']);
    for (const x of after.suggestions) expect(x).toMatchObject({ personId: jane, strong: true });
  });

  it('confirming writes a face tag to the GEDCOM file; rejecting is remembered', async () => {
    const { suggestions: list } = await suggestions();
    const page = list.find((x) => x.path === 'Album/page 7.jpg')!;
    const side = list.find((x) => x.path === 'Album/sideways.jpg')!;
    // The page's face is where it was pasted.
    expect(page.crop.left).toBeGreaterThan(900);
    expect(page.crop.left + page.crop.width).toBeLessThan(1200);
    await req('POST', '/api/faces/confirm', { items: [{ faceId: page.faceId, treeId: tree, personId: jane }] });
    await req('POST', '/api/faces/reject', { items: [{ faceId: side.faceId, treeId: tree, personId: jane }] });
    expect((await suggestions()).suggestions).toEqual([]);
    const ged = readFileSync(join(dataDir, 'trees', tree, 'tree.ged'), 'utf8');
    expect(ged).toContain('FILE Album/page%207.jpg');
    expect(ged.match(/2 CROP/g)).toHaveLength(2);
  });

  it('lists the faces in one photo with a guess', async () => {
    const r = (await req('POST', '/api/faces/find', { path: 'Album/page 7.jpg' })).json();
    expect(r.faces).toMatchObject([{ tagged: true, guesses: [] }]);
    expect((await req('POST', '/api/faces/find', { path: 'Album/barn.jpg' })).json()).toEqual({ faces: [] });
    expect((await req('POST', '/api/faces/find', { path: '../etc/passwd' })).statusCode).toBe(404);
  });

  it('refuses faces that no longer exist, without changing any tree', async () => {
    expect((await req('POST', '/api/faces/confirm', { items: [{ faceId: 99999, treeId: tree, personId: jane }] })).statusCode).toBe(409);
  });

  it('is for editors only, and only an admin can delete the data', async () => {
    await req('POST', '/api/users', { username: 'viewer', displayName: 'V', password: 'another long password', role: 'viewer' });
    const login = await req('POST', '/api/auth/login', { username: 'viewer', password: 'another long password' }, '');
    const viewer = String([login.headers['set-cookie']].flat()[0]).split(';')[0];
    for (const [m, u] of [['GET', '/api/faces/suggestions'], ['POST', '/api/faces/run'], ['DELETE', '/api/faces']]) {
      expect((await req(m, u, undefined, viewer)).statusCode).toBe(403);
    }
    expect((await req('DELETE', '/api/faces')).json()).toMatchObject({ faces: 0, waiting: 5 });
    expect(readFileSync(join(dataDir, 'trees', tree, 'tree.ged'), 'utf8').match(/2 CROP/g)).toHaveLength(2);
  });
});
