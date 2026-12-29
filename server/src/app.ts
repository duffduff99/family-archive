import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import type { Me, Role } from './api-types.js';
import { AuthError, ROLE_RANK, SESSION_COOKIE, SessionService, UserService } from './auth.js';
import type { Config } from './config.js';
import { openDb, type DB } from './db.js';
import { FaceService } from './faces/service.js';
import { setGedcomAppVersion } from './gedcom/convert.js';
import { EditError } from './gedcom/edit.js';
import { Library } from './library.js';
import { MediaService } from './media.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerFaceRoutes } from './routes/faces.js';
import { registerFileRoutes } from './routes/files.js';
import { registerTreeRoutes } from './routes/trees.js';
import { TreeStore } from './trees.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: Me | null;
  }
}

export interface AppContext {
  config: Config;
  db: DB;
  users: UserService;
  sessions: SessionService;
  trees: TreeStore;
  library: Library;
  media: MediaService;
  faces: FaceService;
  /** Present while no user exists: needed to create the first admin. */
  setupToken: string | null;
}

export async function buildApp(config: Config): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  setGedcomAppVersion(config.appVersion);
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 2 * 1024 * 1024,
  });
  const log = (msg: string) => app.log.info(msg);

  const db = openDb(join(config.dataDir, 'app.sqlite'));
  const users = new UserService(db);
  const sessions = new SessionService(db, config.sessionDays);
  const trees = new TreeStore(config.dataDir, log);
  const library = new Library(config.libraryDir, trees, log);
  const media = new MediaService(join(config.dataDir, 'cache'), db, log);
  const faces = new FaceService(join(config.dataDir, 'faces.sqlite'), config.modelsDir, library, trees, log);
  trees.onChange = () => {
    library.refreshLinks();
    faces.invalidate();
  };
  library.onScanned = () => faces.invalidate();
  trees.loadAll();

  if (users.count() === 0 && config.initialAdmin) {
    await users.create({ ...config.initialAdmin, role: 'admin' });
    log(`Created the first admin account "${config.initialAdmin.username}" from INITIAL_ADMIN_USERNAME.`);
  }
  const ctx: AppContext = { config, db, users, sessions, trees, library, media, faces, setupToken: null };
  if (users.count() === 0) {
    ctx.setupToken = randomBytes(6).toString('hex');
    app.log.warn(
      `\n\n  No accounts exist yet. Open the app in your browser and create the first admin account.\n  Setup code: ${ctx.setupToken}\n`,
    );
  }

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, { global: false });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        workerSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    // HTTPS is handled by your reverse proxy; let it decide about HSTS.
    strictTransportSecurity: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });

  // --- Who is signed in, and cross-site request protection -------------------
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    const token = req.cookies[SESSION_COOKIE];
    const session = ctx.sessions.resolve(token);
    req.user = session?.user ?? null;
    if (session?.renewed && token) setSessionCookie(req, reply, ctx, token, session.renewed);

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      // Browsers cannot add custom headers to cross-site requests without CORS (which this
      // app never allows), so this header proves the request came from the app itself.
      if (req.headers['x-requested-with'] !== 'family-archive') {
        return reply.code(403).send({ error: 'Missing request header.' });
      }
      const origin = req.headers.origin;
      if (origin) {
        const host = req.headers['x-forwarded-host'] ?? req.headers.host;
        try {
          if (new URL(origin).host !== host) return reply.code(403).send({ error: 'Cross-site request refused.' });
        } catch {
          return reply.code(403).send({ error: 'Cross-site request refused.' });
        }
      }
    }
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof EditError || err instanceof AuthError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({ error: `Invalid ${first?.path.join('.') || 'request'}: ${first?.message ?? 'bad value'}` });
    }
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    req.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on the server. The details are in the server log.' });
  });

  app.get('/api/health', async () => ({ ok: true, version: config.appVersion }));

  await registerAuthRoutes(app, ctx);
  await registerTreeRoutes(app, ctx);
  await registerFileRoutes(app, ctx);
  await registerFaceRoutes(app, ctx);

  app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'Not found.' }));

  // --- The web app --------------------------------------------------------------
  if (existsSync(join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      wildcard: false,
      index: false,
      setHeaders(res, path) {
        if (/[\\/]assets[\\/]/.test(path)) res.header('Cache-Control', 'public, max-age=31536000, immutable');
        else res.header('Cache-Control', 'no-cache');
      },
    });
    // Every file of the built web app has its own route (wildcard: false); any other path is a
    // page of the single-page app, so it gets index.html.
    // A path that looks like a file (has an extension) and was not found is a real 404, so a
    // stale or missing script never gets HTML back.
    app.get('/*', async (req, reply) => {
      const path = req.url.split('?')[0];
      if (/\.[a-z0-9]{1,8}$/i.test(path)) return reply.code(404).type('text/plain').send('Not found');
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  } else {
    app.get('/', async () => ({ message: 'API is running. The web app is not built (run npm run build) or is served by Vite in development.' }));
  }

  // --- Background jobs ----------------------------------------------------------
  void library.scan();
  if (config.rescanMinutes > 0) {
    const t = setInterval(() => void library.scan(), config.rescanMinutes * 60_000);
    t.unref();
  }
  const purge = setInterval(() => sessions.purgeExpired(), 3600_000);
  purge.unref();
  app.addHook('onClose', async () => {
    clearInterval(purge);
    await faces.close();
    db.close();
  });

  return { app, ctx };
}

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, ctx: AppContext, token: string, expires: Date): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.config.secureCookies === 'auto' ? req.protocol === 'https' : ctx.config.secureCookies,
    expires,
  });
}

/** preHandler that requires a signed-in user with at least the given role. */
export function requireRole(role: Role) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: 'Please sign in.' });
    if (ROLE_RANK[req.user.role] < ROLE_RANK[role]) {
      return reply.code(403).send({ error: role === 'admin' ? 'Only admins can do that.' : 'Your account can view but not edit.' });
    }
  };
}
