import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AppContext, requireRole, setSessionCookie } from '../app.js';
import { AuthError, safeEqual, SESSION_COOKIE } from '../auth.js';

const role = z.enum(['admin', 'editor', 'viewer']);

export async function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/setup', async () => ({ needsSetup: ctx.setupToken !== null }));

  app.post('/api/setup', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = z
      .object({ code: z.string(), username: z.string(), displayName: z.string().optional(), password: z.string() })
      .parse(req.body);
    if (!ctx.setupToken) throw new AuthError('Setup is already complete.', 409);
    if (!safeEqual(body.code.trim().toLowerCase(), ctx.setupToken)) throw new AuthError('That setup code is not right. It is printed in the server log.', 403);
    const user = await ctx.users.create({ username: body.username, displayName: body.displayName, password: body.password, role: 'admin' });
    ctx.setupToken = null;
    const s = ctx.sessions.create(user.id, req.headers['user-agent']);
    setSessionCookie(req, reply, ctx, s.token, s.expires);
    return { user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } };
  });

  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } }, async (req, reply) => {
    const body = z.object({ username: z.string().max(100), password: z.string().max(600) }).parse(req.body);
    const user = await ctx.users.authenticate(body.username, body.password);
    if (!user) {
      req.log.warn({ username: body.username.slice(0, 64), ip: req.ip }, 'failed sign-in');
      throw new AuthError('Wrong username or password.', 401);
    }
    const s = ctx.sessions.create(user.id, req.headers['user-agent']);
    setSessionCookie(req, reply, ctx, s.token, s.expires);
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    ctx.sessions.destroy(req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Please sign in.', needsSetup: ctx.setupToken !== null });
    return { user: req.user };
  });

  app.post('/api/auth/password', { preHandler: requireRole('viewer') }, async (req) => {
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body);
    await ctx.users.changeOwnPassword(req.user!.id, body.current, body.next, req.cookies[SESSION_COOKIE]);
    return { ok: true };
  });

  // --- User management (admins) -------------------------------------------------
  app.get('/api/users', { preHandler: requireRole('admin') }, async () => ({ users: ctx.users.list() }));

  app.post('/api/users', { preHandler: requireRole('admin') }, async (req) => {
    const body = z.object({ username: z.string(), displayName: z.string().optional(), password: z.string(), role }).parse(req.body);
    return { user: await ctx.users.create(body) };
  });

  app.patch('/api/users/:id', { preHandler: requireRole('admin') }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({ displayName: z.string().optional(), role: role.optional(), disabled: z.boolean().optional(), password: z.string().optional() })
      .parse(req.body);
    if (id === req.user!.id && (body.disabled || (body.role && body.role !== 'admin'))) {
      throw new AuthError('You cannot remove your own admin access. Ask another admin.');
    }
    return { user: await ctx.users.update(id, body) };
  });

  app.delete('/api/users/:id', { preHandler: requireRole('admin') }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    if (id === req.user!.id) throw new AuthError('You cannot delete your own account.');
    ctx.users.delete(id);
    return { ok: true };
  });
}
