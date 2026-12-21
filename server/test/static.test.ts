import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let app: FastifyInstance;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fa-static-'));
  const web = join(dir, 'web');
  mkdirSync(join(web, 'assets'), { recursive: true });
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(web, 'assets', 'app-abc123.js'), 'console.log(1)');
  mkdirSync(join(dir, 'lib'));
  const config = loadConfig({ DATA_DIR: join(dir, 'data'), LIBRARY_DIR: join(dir, 'lib'), WEB_DIR: web, LOG_LEVEL: 'silent', RESCAN_MINUTES: '0' });
  ({ app } = await buildApp(config));
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('serving the web app', () => {
  it('serves built assets with long caching', async () => {
    const r = await app.inject({ url: '/assets/app-abc123.js' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toContain('immutable');
  });

  it('answers app routes with index.html', async () => {
    const r = await app.inject({ url: '/t/some-tree/person/I1' });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('<title>app</title>');
    expect(r.headers['cache-control']).toBe('no-cache');
  });

  it('gives a real 404 for missing files instead of the page', async () => {
    const r = await app.inject({ url: '/assets/app-old999.js' });
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toContain('<title>');
  });

  it('does not let unknown API paths fall through to the page', async () => {
    const r = await app.inject({ url: '/api/nope' });
    expect(r.statusCode).toBe(404);
  });

  it('sends security headers', async () => {
    const r = await app.inject({ url: '/' });
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
});
