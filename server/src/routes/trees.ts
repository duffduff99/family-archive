import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import type { TreeGraph } from '../api-types.js';
import { type AppContext, requireRole } from '../app.js';
import { buildArchiveZip } from '../export.js';
import { EditError } from '../gedcom/edit.js';
import { normalizeRelPath } from '../gedcom/paths.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const sex = z.enum(['M', 'F', 'X', 'U']);
const text = (max = 500) => z.string().max(max);
const crop = z.object({ left: z.number().min(0), top: z.number().min(0), width: z.number().positive(), height: z.number().positive() });
const eventInput = z.object({
  tag: z.string().regex(/^_?[A-Z0-9]{3,15}$/),
  type: text(200).optional(),
  value: text(500).optional(),
  date: text(200).optional(),
  place: text(500).optional(),
});
const newPerson = z.object({
  given: text(200).optional(),
  surname: text(200).optional(),
  sex: sex.optional(),
  birthDate: text(200).optional(),
  birthPlace: text(500).optional(),
  deathDate: text(200).optional(),
  deathPlace: text(500).optional(),
});
const relationType = z.enum(['parent', 'child', 'spouse', 'sibling']);

type P = { treeId: string; pid: string; rid: string; fid: string; mid: string; index: string; file: string };

export async function registerTreeRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const viewer = { preHandler: requireRole('viewer') };
  const editor = { preHandler: requireRole('editor') };
  const admin = { preHandler: requireRole('admin') };
  const fileExists = (p: string) => ctx.library.has(p);

  const personDetail = (treeId: string, pid: string) => {
    const t = ctx.trees.get(treeId);
    const d = t.index.detail(pid, treeId, fileExists);
    if (!d) throw new EditError('Person not found.', 404);
    return d;
  };

  // --- Trees ----------------------------------------------------------------------
  app.get('/api/trees', viewer, async () => ({ trees: ctx.trees.list().map((t) => t.info()) }));

  app.post('/api/trees', admin, async (req) => {
    const body = z.object({ name: text(100) }).parse(req.body);
    return { tree: ctx.trees.create(body.name).info() };
  });

  app.post('/api/trees/import', admin, async (req) => {
    const file = await req.file();
    if (!file) throw new EditError('Please choose a GEDCOM file.');
    const bytes = await file.toBuffer();
    const fields = file.fields as Record<string, { value?: string } | undefined>;
    const name = (fields.name?.value ?? '').trim() || file.filename.replace(/\.ged(com)?$/i, '') || 'Family tree';
    return ctx.trees.import(name, bytes, file.filename);
  });

  app.patch('/api/trees/:treeId', editor, async (req) => {
    const { treeId } = req.params as P;
    const body = z.object({ name: text(100).optional(), homePersonId: id.optional() }).parse(req.body);
    if (body.name !== undefined) {
      if (req.user!.role !== 'admin') throw new EditError('Only admins can rename trees.', 403);
      ctx.trees.rename(treeId, body.name);
    }
    if (body.homePersonId) ctx.trees.setHomePerson(treeId, body.homePersonId);
    return { tree: ctx.trees.get(treeId).info() };
  });

  app.delete('/api/trees/:treeId', admin, async (req) => {
    ctx.trees.remove((req.params as P).treeId);
    return { ok: true };
  });

  app.get('/api/trees/:treeId/graph', viewer, async (req): Promise<TreeGraph> => {
    const t = ctx.trees.get((req.params as P).treeId);
    const g = t.index.graph();
    return { treeId: t.id, treeName: t.meta.name, homePersonId: t.info().homePersonId, ...g };
  });

  // --- People -----------------------------------------------------------------------
  app.get('/api/trees/:treeId/people/:pid', viewer, async (req) => {
    const { treeId, pid } = req.params as P;
    return { person: personDetail(treeId, pid) };
  });

  /** Create a person, optionally connected to someone (as their parent, child, spouse or sibling). */
  app.post('/api/trees/:treeId/people', editor, async (req) => {
    const { treeId } = req.params as P;
    const body = z
      .object({ person: newPerson, relation: z.object({ type: relationType, of: id, familyId: id.optional() }).optional() })
      .parse(req.body);
    const newId = ctx.trees.edit(treeId, (ed) => {
      const pid = ed.createPerson(body.person);
      if (body.relation) connect(ed, body.relation.type, body.relation.of, pid, body.relation.familyId);
      return pid;
    });
    return { id: newId };
  });

  app.patch('/api/trees/:treeId/people/:pid', editor, async (req) => {
    const { treeId, pid } = req.params as P;
    const body = z
      .object({
        given: text(200).optional(),
        surname: text(200).optional(),
        prefix: text(100).optional(),
        suffix: text(100).optional(),
        nickname: text(200).optional(),
        sex: sex.optional(),
        note: text(50_000).optional(),
      })
      .parse(req.body);
    ctx.trees.edit(treeId, (ed) => ed.updatePerson(pid, body));
    return { person: personDetail(treeId, pid) };
  });

  app.delete('/api/trees/:treeId/people/:pid', editor, async (req) => {
    const { treeId, pid } = req.params as P;
    ctx.trees.edit(treeId, (ed) => ed.deletePerson(pid));
    return { ok: true };
  });

  // --- Events (on a person or a family) ---------------------------------------------
  app.post('/api/trees/:treeId/records/:rid/events', editor, async (req) => {
    const { treeId, rid } = req.params as P;
    const body = eventInput.parse(req.body);
    ctx.trees.edit(treeId, (ed) => ed.addEvent(rid, body));
    return { ok: true };
  });

  app.put('/api/trees/:treeId/records/:rid/events/:index', editor, async (req) => {
    const { treeId, rid, index } = req.params as P;
    const body = eventInput.extend({ expectedTag: z.string() }).parse(req.body);
    ctx.trees.edit(treeId, (ed) => ed.updateEvent(rid, Number(index), body.expectedTag, body));
    return { ok: true };
  });

  app.delete('/api/trees/:treeId/records/:rid/events/:index', editor, async (req) => {
    const { treeId, rid, index } = req.params as P;
    const { tag } = z.object({ tag: z.string() }).parse(req.query);
    ctx.trees.edit(treeId, (ed) => ed.deleteEvent(rid, Number(index), tag));
    return { ok: true };
  });

  // --- Relationships ------------------------------------------------------------------
  /** Connect two existing people. */
  app.post('/api/trees/:treeId/relationships', editor, async (req) => {
    const { treeId } = req.params as P;
    const body = z.object({ type: relationType, personId: id, otherId: id, familyId: id.optional() }).parse(req.body);
    ctx.trees.edit(treeId, (ed) => connect(ed, body.type, body.personId, body.otherId, body.familyId));
    return { ok: true };
  });

  app.delete('/api/trees/:treeId/families/:fid/members/:pid', editor, async (req) => {
    const { treeId, fid, pid } = req.params as P;
    ctx.trees.edit(treeId, (ed) => ed.removeFromFamily(fid, pid));
    return { ok: true };
  });

  // --- Links to files on the share -------------------------------------------------------
  app.post('/api/trees/:treeId/people/:pid/media', editor, async (req) => {
    const { treeId, pid } = req.params as P;
    const body = z.object({ paths: z.array(z.string().max(1000)).min(1).max(500), crop: crop.nullable().optional() }).parse(req.body);
    for (const p of body.paths) {
      if (!ctx.library.has(p)) throw new EditError(`File not found on the archive share: ${p}`, 404);
    }
    ctx.trees.edit(treeId, (ed) => {
      for (const p of body.paths) ed.linkMedia(pid, normalizeRelPath(p), body.crop);
    });
    return { person: personDetail(treeId, pid) };
  });

  app.patch('/api/trees/:treeId/people/:pid/media/:mid', editor, async (req) => {
    const { treeId, pid, mid } = req.params as P;
    const body = z.object({ crop: crop.nullable().optional(), primary: z.literal(true).optional() }).parse(req.body);
    ctx.trees.edit(treeId, (ed) => {
      if (body.crop !== undefined) ed.setMediaCrop(pid, mid, body.crop);
      if (body.primary) ed.setPrimaryMedia(pid, mid);
    });
    return { person: personDetail(treeId, pid) };
  });

  app.delete('/api/trees/:treeId/people/:pid/media/:mid', editor, async (req) => {
    const { treeId, pid, mid } = req.params as P;
    ctx.trees.edit(treeId, (ed) => ed.unlinkMedia(pid, mid));
    return { person: personDetail(treeId, pid) };
  });

  app.get('/api/trees/:treeId/missing-files', viewer, async (req) => {
    const t = ctx.trees.get((req.params as P).treeId);
    return { missing: t.missingFiles(fileExists) };
  });

  app.post('/api/trees/:treeId/media/:mid/relink', editor, async (req) => {
    const { treeId, mid } = req.params as P;
    const body = z.object({ path: z.string().max(1000) }).parse(req.body);
    if (!ctx.library.has(body.path)) throw new EditError('File not found on the archive share.', 404);
    ctx.trees.get(treeId).relinkMedia(mid, normalizeRelPath(body.path));
    ctx.library.refreshLinks();
    return { ok: true };
  });

  // --- Export and history ------------------------------------------------------------------
  app.get('/api/trees/:treeId/export', editor, async (req, reply) => {
    const t = ctx.trees.get((req.params as P).treeId);
    const { format } = z.object({ format: z.enum(['gedcom7', 'gedcom551']).default('gedcom7') }).parse(req.query);
    const body = t.exportGedcom(format === 'gedcom7' ? '7' : '5.5.1');
    const name = `${t.meta.name}${format === 'gedcom551' ? ' (GEDCOM 5.5.1)' : ''}.ged`;
    return reply
      .header('Content-Type', 'text/plain; charset=utf-8')
      .header('Content-Disposition', contentDisposition(name))
      .send(body);
  });

  app.get('/api/export/archive.zip', editor, async (_req, reply) => {
    const zip = await buildArchiveZip(ctx.trees, ctx.library, ctx.media, ctx.config.appVersion);
    const date = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', contentDisposition(`family-archive-export-${date}.zip`))
      .send(Buffer.from(zip));
  });

  app.get('/api/trees/:treeId/history', admin, async (req) => ({ history: ctx.trees.get((req.params as P).treeId).history() }));

  app.get('/api/trees/:treeId/history/:file', admin, async (req, reply) => {
    const { treeId, file } = req.params as P;
    const t = ctx.trees.get(treeId);
    const p = t.historyFilePath(file);
    return reply
      .header('Content-Type', 'text/plain; charset=utf-8')
      .header('Content-Disposition', contentDisposition(`${t.meta.name} - ${file}`))
      .send(createReadStream(p));
  });

  app.post('/api/trees/:treeId/history/:file/restore', admin, async (req) => {
    const { treeId, file } = req.params as P;
    ctx.trees.get(treeId).restore(file);
    ctx.library.refreshLinks();
    return { tree: ctx.trees.get(treeId).info() };
  });
}

function connect(
  ed: import('../gedcom/edit.js').TreeEditor,
  type: 'parent' | 'child' | 'spouse' | 'sibling',
  personId: string,
  otherId: string,
  familyId?: string,
): void {
  // "otherId is the <type> of personId"
  if (type === 'parent') ed.addParent(personId, otherId);
  else if (type === 'child') ed.addChild(personId, otherId, familyId);
  else if (type === 'spouse') ed.addSpouse(personId, otherId);
  else ed.addSibling(personId, otherId);
}

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
