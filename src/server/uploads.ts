import multer from 'multer';
import type { IncomingMedia } from '../bot/engine.js';
import type { MessageType } from '../conversations/repository.js';
import { documentKind } from '../lib/documents.js';

/** Archivos que se aceptan en el chat web y en la consola de pruebas. */
export const chatUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 } });

export class UnsupportedFileError extends Error {
  readonly status = 415;
}

/** Clasifica un archivo subido como imagen, nota de voz o documento. */
export function incomingFromUpload(file: { buffer: Buffer; mimetype: string; originalname: string }): { type: MessageType; media: IncomingMedia } {
  const mime = (file.mimetype || '').split(';')[0]!.trim().toLowerCase();
  // El nombre lo pone el navegador del visitante: se limpia antes de guardarlo.
  const filename = file.originalname.replace(/[\\/\u0000-\u001f]/g, '').slice(0, 120) || null;
  const media: IncomingMedia = { buffer: file.buffer, mimeType: file.mimetype || 'application/octet-stream', filename };
  if (/^image\/(jpeg|png|webp|gif)$/.test(mime)) return { type: 'image', media };
  if (/^audio\/(webm|ogg|mpeg|mp3|mp4|m4a|x-m4a|aac|wav|x-wav)$/.test(mime)) return { type: 'audio', media };
  if (documentKind(mime, filename)) return { type: 'document', media };
  throw new UnsupportedFileError('Ese tipo de archivo no se puede leer. Envía una foto, una nota de voz o un PDF, Word, Excel o texto.');
}
