import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const root = join(import.meta.dirname, '../..');
let app: FastifyInstance;
let ctx: AppContext;
let dataDir: string;
let libraryDir: string;
let adminCookie = '';
let treeId = '';

const H = { 'x-requested-with': 'family-archive' };

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const set = res.headers['set-cookie'];
  const first = Array.isArray(set) ? set[0] : String(set);
  return first.split(';')[0];
}

async function req(method: string, url: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  return app.inject({
    method: method as 'GET',
    url,
    headers: { ...H, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) },
    ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
  });
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'fa-data-'));
  libraryDir = mkdtempSync(join(tmpdir(), 'fa-lib-'));
  execFileSync('npx', ['tsx', join(root, 'scripts/make-sample-data.ts'), libraryDir], { cwd: root, stdio: 'ignore' });
  writeFileSync(join(dataDir, 'outside-secret.txt'), 'secret');
  const config = loadConfig({ DATA_DIR: dataDir, LIBRARY_DIR: libraryDir, LOG_LEVEL: 'silent', WEB_DIR: join(dataDir, 'no-web'), RESCAN_MINUTES: '0' });
  ({ app, ctx } = await buildApp(config));
  await ctx.library.scan();
}, 60_000);

afterAll(async () => {
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(libraryDir, { recursive: true, force: true });
});

describe('first-run setup and sign-in', () => {
  it('requires the setup code from the log', async () => {
    expect((await req('GET', '/api/setup')).json()).toEqual({ needsSetup: true });
    const bad = await req('POST', '/api/setup', { body: { code: 'nope', username: 'admin', password: 'correct horse battery' } });
    expect(bad.statusCode).toBe(403);
    const ok = await req('POST', '/api/setup', { body: { code: ctx.setupToken, username: 'admin', displayName: 'Admin', password: 'correct horse battery' } });
    expect(ok.statusCode).toBe(200);
    adminCookie = cookieFrom(ok);
    expect(adminCookie).toMatch(/^fa_session=/);
    expect((await req('GET', '/api/setup')).json()).toEqual({ needsSetup: false });
  });

  it('rejects requests without a session', async () => {
    expect((await req('GET', '/api/trees')).statusCode).toBe(401);
    expect((await req('GET', '/api/files/raw?path=Unsorted/IMG_2041.jpg')).statusCode).toBe(401);
  });

  it('rejects wrong passwords and accepts right ones', async () => {
    expect((await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong password!' } })).statusCode).toBe(401);
    expect((await req('POST', '/api/auth/login', { body: { username: 'nobody', password: 'wrong password!' } })).statusCode).toBe(401);
    const ok = await req('POST', '/api/auth/login', { body: { username: 'ADMIN', password: 'correct horse battery' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['set-cookie']).toMatch(/HttpOnly/);
    expect(ok.headers['set-cookie']).toMatch(/SameSite=Lax/);
  });

  it('refuses state-changing requests without the app header or from another site', async () => {
    const noHeader = await app.inject({ method: 'POST', url: '/api/trees', headers: { cookie: adminCookie }, payload: { name: 'x' } });
    expect(noHeader.statusCode).toBe(403);
    const crossSite = await req('POST', '/api/trees', { cookie: adminCookie, body: { name: 'x' }, headers: { origin: 'https://evil.example', host: 'tree.local' } });
    expect(crossSite.statusCode).toBe(403);
  });

  it('enforces password length', async () => {
    const r = await req('POST', '/api/users', { cookie: adminCookie, body: { username: 'short', password: 'abc', role: 'viewer' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('trees', () => {
  it('imports a GEDCOM 5.5.1 file', async () => {
    const boundary = '----fa';
    const file = readFileSync(join(root, 'sample/sample-ancestry-export.ged'));
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nHartley Family\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="export.ged"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const r = await app.inject({
      method: 'POST',
      url: '/api/trees/import',
      headers: { ...H, cookie: adminCookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    treeId = body.tree.id;
    expect(body.tree.name).toBe('Hartley Family');
    expect(body.stats.people).toBe(54);
    expect(body.stats.externalFiles).toBeGreaterThan(0);
    const ged = readFileSync(join(dataDir, 'trees', treeId, 'tree.ged'), 'utf8');
    expect(ged).toContain('2 VERS 7.0');
    expect(readFileSync(join(dataDir, 'trees', treeId, 'original-import.ged'))).toEqual(file);
  });

  it('serves the graph and person details', async () => {
    const g = (await req('GET', `/api/trees/${treeId}/graph`, { cookie: adminCookie })).json();
    expect(g.people).toHaveLength(54);
    expect(g.homePersonId).toBe('I1');
    const p = (await req('GET', `/api/trees/${treeId}/people/I1`, { cookie: adminCookie })).json().person;
    expect(p.name.full).toBe('Daniel James Hartley');
  });

  it('creates a person connected as a child and edits them', async () => {
    const r = await req('POST', `/api/trees/${treeId}/people`, {
      cookie: adminCookie,
      body: { person: { given: 'Rose', surname: 'Hartley', sex: 'F', birthDate: 'March 3, 2022' }, relation: { type: 'child', of: 'I1' } },
    });
    expect(r.statusCode).toBe(200);
    const id = r.json().id;
    const p = (await req('PATCH', `/api/trees/${treeId}/people/${id}`, { cookie: adminCookie, body: { note: 'Named after her great-grandmother.' } })).json().person;
    expect(p.note).toBe('Named after her great-grandmother.');
    expect(p.events[0]).toMatchObject({ tag: 'BIRT', date: '3 Mar 2022' });
    expect(p.parentFamilies[0].parents.map((x: { id: string }) => x.id)).toContain('I1');
  });

  it('links files and shows them in the archive browser with who is linked', async () => {
    const path = "Dad's Side/Hartley/Portraits/hartley-family-1962.jpg";
    const r = await req('POST', `/api/trees/${treeId}/people/I2/media`, { cookie: adminCookie, body: { paths: [path], crop: { left: 100, top: 100, width: 200, height: 220 } } });
    expect(r.statusCode).toBe(200);
    await req('POST', `/api/trees/${treeId}/people/I3/media`, { cookie: adminCookie, body: { paths: [path] } });
    const info = (await req('GET', `/api/library/file?path=${encodeURIComponent(path)}`, { cookie: adminCookie })).json();
    expect(info.file.links.map((l: { personId: string }) => l.personId).sort()).toEqual(['I2', 'I3']);
    expect(info.file.width).toBe(1200);
    const unlinked = (await req('GET', `/api/library?filter=unlinked&recursive=1`, { cookie: adminCookie })).json();
    expect(unlinked.files.some((f: { path: string }) => f.path === path)).toBe(false);
    expect(unlinked.totals.linked).toBe(1);
    expect(unlinked.totals.unlinked).toBe(unlinked.totals.files - 1);
    const root = (await req('GET', `/api/library`, { cookie: adminCookie })).json();
    expect(root.folders.map((f: { name: string }) => f.name)).toEqual(["Dad's Side", "Mom's Side", 'Unsorted']);
    expect(root.files).toEqual([]);
    expect(JSON.stringify(root)).not.toContain('.DS_Store');
    const ged = readFileSync(join(dataDir, 'trees', treeId, 'tree.ged'), 'utf8');
    expect(ged).toContain('1 FILE Dad%27s%20Side/Hartley/Portraits/hartley-family-1962.jpg');
  });

  it('gives each link the media id needed to retag or unlink it from the file viewer', async () => {
    const path = "Mom's Side/Brennan/brennan-sisters-1930.jpg";
    await req('POST', `/api/trees/${treeId}/people/I3/media`, { cookie: adminCookie, body: { paths: [path] } });
    const before = (await req('GET', `/api/library/file?path=${encodeURIComponent(path)}`, { cookie: adminCookie })).json();
    const link = before.file.links.find((l: { personId: string }) => l.personId === 'I3');
    expect(link.mediaId).toMatch(/^[A-Za-z0-9_]+$/);
    const crop = { left: 10, top: 20, width: 100, height: 120 };
    expect((await req('PATCH', `/api/trees/${treeId}/people/I3/media/${link.mediaId}`, { cookie: adminCookie, body: { crop } })).statusCode).toBe(200);
    const tagged = (await req('GET', `/api/library/file?path=${encodeURIComponent(path)}`, { cookie: adminCookie })).json();
    expect(tagged.file.links[0].crop).toEqual(crop);
    expect((await req('DELETE', `/api/trees/${treeId}/people/I3/media/${link.mediaId}`, { cookie: adminCookie })).statusCode).toBe(200);
    const after = (await req('GET', `/api/library/file?path=${encodeURIComponent(path)}`, { cookie: adminCookie })).json();
    expect(after.file.links).toEqual([]);
  });

  it('refuses links to files that are not on the share', async () => {
    const r = await req('POST', `/api/trees/${treeId}/people/I2/media`, { cookie: adminCookie, body: { paths: ['nope.jpg'] } });
    expect(r.statusCode).toBe(404);
  });

  it('exports GEDCOM 7, GEDCOM 5.5.1 and the archive zip', async () => {
    const g7 = await req('GET', `/api/trees/${treeId}/export?format=gedcom7`, { cookie: adminCookie });
    expect(g7.headers['content-disposition']).toMatch(/Hartley Family\.ged/);
    expect(g7.body).toContain('2 VERS 7.0');
    const g5 = await req('GET', `/api/trees/${treeId}/export?format=gedcom551`, { cookie: adminCookie });
    expect(g5.body).toContain('2 VERS 5.5.1');
    const zip = await req('GET', `/api/export/archive.zip`, { cookie: adminCookie });
    expect(zip.statusCode).toBe(200);
    const files = unzipSync(new Uint8Array(zip.rawPayload));
    const names = Object.keys(files);
    expect(names).toContain('_family-tree/README.txt');
    expect(names).toContain('_family-tree/Hartley Family/Hartley Family.ged');
    expect(names).toContain('_family-tree/Hartley Family/Hartley Family (GEDCOM 5.5.1).ged');
    expect(names).toContain('_family-tree/site/index.html');
    const person = strFromU8(files['_family-tree/site/Hartley Family/people/I2.html']);
    expect(person).toContain('Robert Hartley');
    expect(person).toContain('../../../../Dad\'s%20Side/Hartley/Portraits/hartley-family-1962.jpg');
  });

  it('keeps history copies', async () => {
    const h = (await req('GET', `/api/trees/${treeId}/history`, { cookie: adminCookie })).json().history;
    expect(h.some((e: { kind: string }) => e.kind === 'original-import')).toBe(true);
    expect(h.some((e: { kind: string }) => e.kind === 'snapshot')).toBe(true);
  });
});

describe('files', () => {
  it('serves files with range support', async () => {
    const full = await req('GET', `/api/files/raw?path=${encodeURIComponent("Dad's Side/Hartley/Letters/letter-1923-03-14.pdf")}`, { cookie: adminCookie });
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('application/pdf');
    const part = await req('GET', `/api/files/raw?path=${encodeURIComponent("Dad's Side/Hartley/Letters/letter-1923-03-14.pdf")}`, { cookie: adminCookie, headers: { range: 'bytes=0-9' } });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe('%PDF-1.4\n1');
    expect(part.headers['content-range']).toMatch(/^bytes 0-9\/\d+$/);
  });

  it('makes thumbnails, including cropped ones and PDFs', async () => {
    const t = await req('GET', `/api/files/thumb?size=256&path=${encodeURIComponent('Unsorted/IMG_2041.jpg')}`, { cookie: adminCookie });
    expect(t.statusCode).toBe(200);
    expect(t.headers['content-type']).toBe('image/webp');
    const c = await req('GET', `/api/files/thumb?size=128&crop=10,10,100,100&path=${encodeURIComponent('Unsorted/IMG_2041.jpg')}`, { cookie: adminCookie });
    expect(c.statusCode).toBe(200);
    const pdf = await req('GET', `/api/files/thumb?size=256&path=${encodeURIComponent("Mom's Side/Brennan/passenger-list-1847.pdf")}`, { cookie: adminCookie });
    expect([200, 404]).toContain(pdf.statusCode); // 404 only when poppler is not installed
  });

  it('never serves anything outside the archive', async () => {
    for (const p of ['../outside-secret.txt', '/etc/passwd', `${dataDir}/outside-secret.txt`, 'Unsorted/../../etc/passwd', 'Unsorted/.DS_Store']) {
      const r = await req('GET', `/api/files/raw?path=${encodeURIComponent(p)}`, { cookie: adminCookie });
      expect(r.statusCode, p).toBeGreaterThanOrEqual(400);
      expect(r.body).not.toContain('secret');
      expect(r.body).not.toContain('root:');
    }
  });
});

describe('roles', () => {
  let viewerCookie = '';
  it('viewers can read but not edit', async () => {
    const created = await req('POST', '/api/users', { cookie: adminCookie, body: { username: 'cousin', displayName: 'Cousin', password: 'a long enough password', role: 'viewer' } });
    expect(created.statusCode).toBe(200);
    const login = await req('POST', '/api/auth/login', { body: { username: 'cousin', password: 'a long enough password' } });
    viewerCookie = cookieFrom(login);
    expect((await req('GET', `/api/trees/${treeId}/graph`, { cookie: viewerCookie })).statusCode).toBe(200);
    expect((await req('PATCH', `/api/trees/${treeId}/people/I1`, { cookie: viewerCookie, body: { note: 'x' } })).statusCode).toBe(403);
    expect((await req('GET', '/api/users', { cookie: viewerCookie })).statusCode).toBe(403);
    expect((await req('GET', `/api/export/archive.zip`, { cookie: viewerCookie })).statusCode).toBe(403);
  });
  it('disabling a user ends their sessions', async () => {
    const users = (await req('GET', '/api/users', { cookie: adminCookie })).json().users;
    const cousin = users.find((u: { username: string }) => u.username === 'cousin');
    await req('PATCH', `/api/users/${cousin.id}`, { cookie: adminCookie, body: { disabled: true } });
    expect((await req('GET', `/api/trees`, { cookie: viewerCookie })).statusCode).toBe(401);
  });
  it('changing your own password signs out your other devices but not this one', async () => {
    await req('POST', '/api/users', { cookie: adminCookie, body: { username: 'aunt', password: 'first long password', role: 'editor' } });
    const phone = cookieFrom(await req('POST', '/api/auth/login', { body: { username: 'aunt', password: 'first long password' } }));
    const laptop = cookieFrom(await req('POST', '/api/auth/login', { body: { username: 'aunt', password: 'first long password' } }));
    const wrong = await req('POST', '/api/auth/password', { cookie: laptop, body: { current: 'not it at all', next: 'second long password' } });
    expect(wrong.statusCode).toBe(403);
    const ok = await req('POST', '/api/auth/password', { cookie: laptop, body: { current: 'first long password', next: 'second long password' } });
    expect(ok.statusCode).toBe(200);
    expect((await req('GET', '/api/auth/me', { cookie: laptop })).statusCode).toBe(200);
    expect((await req('GET', '/api/auth/me', { cookie: phone })).statusCode).toBe(401);
    expect((await req('POST', '/api/auth/login', { body: { username: 'aunt', password: 'first long password' } })).statusCode).toBe(401);
    expect((await req('POST', '/api/auth/login', { body: { username: 'aunt', password: 'second long password' } })).statusCode).toBe(200);
  });
  it('the last admin cannot be removed', async () => {
    const users = (await req('GET', '/api/users', { cookie: adminCookie })).json().users;
    const admin = users.find((u: { username: string }) => u.username === 'admin');
    expect((await req('PATCH', `/api/users/${admin.id}`, { cookie: adminCookie, body: { role: 'viewer' } })).statusCode).toBe(400);
  });
});
