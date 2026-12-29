import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AppContext, requireRole } from '../app.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

export async function registerFaceRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const editor = { preHandler: requireRole('editor') };
  const admin = { preHandler: requireRole('admin') };

  app.get('/api/faces/status', editor, async () => ctx.faces.status());

  app.get('/api/faces/suggestions', editor, async () => ({ suggestions: ctx.faces.suggestions(), hints: ctx.faces.nameHints() }));

  app.post('/api/faces/run', editor, async () => {
    await ctx.library.scan();
    ctx.faces.start();
    return ctx.faces.status();
  });

  app.post('/api/faces/stop', editor, async () => {
    ctx.faces.stop();
    return ctx.faces.status();
  });

  /** Faces in one photo (looks for them now if needed). */
  app.post('/api/faces/find', editor, async (req) => {
    const { path } = z.object({ path: z.string().max(1000) }).parse(req.body);
    return { faces: await ctx.faces.facesIn(path) };
  });

  /** "Yes, that is them": saves face tags in the trees. */
  app.post('/api/faces/confirm', editor, async (req) => {
    const { items } = z.object({ items: z.array(z.object({ faceId: z.number().int(), treeId: id, personId: id })).min(1).max(1000) }).parse(req.body);
    // Look everything up first, so nothing is saved if one of the faces is out of date.
    const byTree = new Map<string, { personId: string; path: string; crop: ReturnType<typeof ctx.faces.tagFor>['crop'] }[]>();
    for (const i of items) byTree.set(i.treeId, [...(byTree.get(i.treeId) ?? []), { personId: i.personId, ...ctx.faces.tagFor(i.faceId) }]);
    for (const treeId of byTree.keys()) ctx.trees.get(treeId);
    for (const [treeId, tags] of byTree) {
      ctx.trees.edit(treeId, (ed) => {
        for (const t of tags) ed.linkMedia(t.personId, t.path, t.crop);
      });
    }
    return { ok: true };
  });

  /** "No, that is not them": never suggested again. */
  app.post('/api/faces/reject', editor, async (req) => {
    const { items } = z
      .object({ items: z.array(z.object({ faceId: z.number().int().optional(), path: z.string().max(1000).optional(), treeId: id, personId: id })).min(1).max(1000) })
      .parse(req.body);
    ctx.faces.reject(items);
    return { ok: true };
  });

  app.delete('/api/faces', admin, async () => {
    await ctx.faces.clear();
    return ctx.faces.status();
  });
}
