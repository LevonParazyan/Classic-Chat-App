import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../../config';
import { auth, requireAuth } from '../../http/middleware';
import { badRequest } from '../../shared/errors';
import { idParam, parse } from '../../shared/validation';
import * as attachments from './attachments.service';

const tmpDir = path.join(config.uploadDir, '.tmp');
fs.mkdirSync(tmpDir, { recursive: true });

const upload = multer({
  dest: tmpDir,
  limits: { fileSize: config.limits.fileBytes, files: 1, fields: 5 },
  defParamCharset: 'utf8',
} as multer.Options);

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth);

attachmentsRouter.post('/chats/:id/attachments', upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('No file uploaded');
  const { comment } = parse(z.object({ comment: z.string().max(500).default('') }), req.body ?? {});
  const attachment = await attachments.uploadAttachment(
    parse(idParam, req.params.id),
    auth(req).userId,
    { path: req.file.path, originalName: req.file.originalname, mimeType: req.file.mimetype || 'application/octet-stream', size: req.file.size },
    comment,
  );
  res.status(201).json({ attachment });
});

attachmentsRouter.get('/attachments/:id', async (req, res) => {
  const id = parse(z.uuid(), req.params.id);
  const file = await attachments.getAttachmentForDownload(id, auth(req).userId);
  const inline = req.query.inline === '1' && file.inlineAllowed;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Type', inline ? file.mimeType : 'application/octet-stream');
  res.attachment(file.name);
  if (inline) res.setHeader('Content-Disposition', res.getHeader('Content-Disposition')!.toString().replace(/^attachment/, 'inline'));
  res.sendFile(file.path);
});

attachmentsRouter.delete('/attachments/:id', async (req, res) => {
  await attachments.discardPendingAttachment(parse(z.uuid(), req.params.id), auth(req).userId);
  res.status(204).end();
});
