import type { FastifyInstance, FastifyReply } from 'fastify';
import { createReadStream, statSync } from 'node:fs';
import { z } from 'zod';
import type { LibraryFileDetail } from '../api-types.js';
import { type AppContext, requireRole } from '../app.js';
import { EditError } from '../gedcom/edit.js';
import { fileKind, mediaTypeForPath, normalizeRelPath } from '../gedcom/paths.js';

const listQuery = z.object({
  dir: z.string().max(1000).optional(),
  filter: z.enum(['all', 'linked', 'unlinked']).optional(),
  kind: z.enum(['all', 'image', 'pdf', 'video', 'audio', 'other']).optional(),
  q: z.string().max(200).optional(),
  recursive: z.enum(['0', '1', 'true', 'false']).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

/** Types the browser may show inline. Everything else is offered as a download. */
const INLINE = /^(image\/(jpeg|png|gif|webp|avif|bmp)|application\/pdf|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg)|text\/plain)$/;

export async function registerFileRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const viewer = { preHandler: requireRole('viewer') };
  const editor = { preHandler: requireRole('editor') };

  app.get('/api/library', viewer, async (req) => {
    const q = listQuery.parse(req.query);
    const listing = ctx.library.list({ ...q, recursive: q.recursive === '1' || q.recursive === 'true' });
    return { ...listing, available: ctx.library.available, error: ctx.library.lastError };
  });

  app.get('/api/library/file', viewer, async (req) => {
    const q = listQuery.extend({ path: z.string().max(1000) }).parse(req.query);
    const entry = ctx.library.entry(q.path);
    if (!entry) throw new EditError('File not found on the archive share.', 404);
    const abs = ctx.library.resolveSafe(entry.path);
    const file: LibraryFileDetail = { ...ctx.library.toFile(entry) };
    const dims = await ctx.media.dimensions(entry.path, abs);
    if (dims) Object.assign(file, dims);
    const nav = ctx.library.neighbours(entry.path, { ...q, recursive: q.recursive === '1' || q.recursive === 'true' });
    return { file, nav };
  });

  app.post('/api/library/rescan', editor, async () => {
    await ctx.library.scan();
    ctx.library.refreshLinks();
    return { scannedAt: ctx.library.scannedAt?.toISOString() ?? null };
  });

  app.get('/api/files/raw', viewer, async (req, reply) => {
    const { path, download } = z.object({ path: z.string().max(1000), download: z.string().optional() }).parse(req.query);
    const abs = ctx.library.resolveSafe(path);
    const rel = normalizeRelPath(path);
    const type = mediaTypeForPath(rel);
    const inline = INLINE.test(type) && !download;
    const name = rel.split('/').pop()!;
    return sendWithRanges(reply, abs, inline ? type : 'application/octet-stream', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`, req.headers.range);
  });

  app.get('/api/files/thumb', viewer, async (req, reply) => {
    const q = z
      .object({
        path: z.string().max(1000),
        size: z.coerce.number().int().default(256),
        crop: z
          .string()
          .regex(/^\d+(\.\d+)?,\d+(\.\d+)?,\d+(\.\d+)?,\d+(\.\d+)?$/)
          .optional(),
      })
      .parse(req.query);
    const abs = ctx.library.resolveSafe(q.path);
    const crop = q.crop ? (([left, top, width, height]) => ({ left, top, width, height }))(q.crop.split(',').map(Number)) : undefined;
    const out = await ctx.media.thumbnail(normalizeRelPath(q.path), abs, q.size, crop);
    return reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=86400').send(createReadStream(out));
  });

  app.get('/api/files/preview', viewer, async (req, reply) => {
    const { path } = z.object({ path: z.string().max(1000) }).parse(req.query);
    const abs = ctx.library.resolveSafe(path);
    const rel = normalizeRelPath(path);
    if (fileKind(rel) !== 'image') throw new EditError('Previews are only made for images.', 404);
    const out = await ctx.media.preview(rel, abs);
    return reply.header('Content-Type', 'image/jpeg').header('Cache-Control', 'private, max-age=86400').send(createReadStream(out));
  });
}

/** Stream a file, supporting HTTP range requests (needed for video seeking and PDF loading). */
function sendWithRanges(reply: FastifyReply, abs: string, type: string, disposition: string, range: string | undefined) {
  const size = statSync(abs).size;
  reply
    .header('Content-Type', type)
    .header('Content-Disposition', disposition)
    .header('Accept-Ranges', 'bytes')
    .header('Cache-Control', 'private, max-age=3600')
    .header('X-Content-Type-Options', 'nosniff');
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
    return reply
      .code(206)
      .header('Content-Range', `bytes ${start}-${end}/${size}`)
      .header('Content-Length', end - start + 1)
      .send(createReadStream(abs, { start, end }));
  }
  return reply.header('Content-Length', size).send(createReadStream(abs));
}
