import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Lectura del texto de los archivos que envían los clientes (PDF, Word, Excel y texto),
 * para que la IA los entienda con cualquier proveedor. Todo se hace en el servidor,
 * sin servicios externos.
 */

export type DocumentKind = 'pdf' | 'word' | 'spreadsheet' | 'text';

export interface ExtractedDocument {
  kind: DocumentKind;
  /** Texto del archivo, recortado a `maxChars`. Vacío si no tiene texto legible (p. ej. un PDF escaneado). */
  text: string;
  pages?: number;
  truncated: boolean;
}

const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const EXCEL_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TEXT_EXT = new Set(['.txt', '.csv', '.tsv', '.md', '.json', '.xml', '.html', '.htm', '.log', '.ics', '.vcf']);

/** Tamaño máximo de un archivo de Excel que se abre (ExcelJS carga todo en memoria). */
const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024;

/** Qué tipo de documento es (o null si no se sabe leer). */
export function documentKind(mimeType: string, filename?: string | null): DocumentKind | null {
  const mime = mimeType.split(';')[0]!.trim().toLowerCase();
  const ext = path.extname(filename ?? '').toLowerCase();
  if (mime === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (mime === WORD_MIME || ext === '.docx') return 'word';
  if (mime === EXCEL_MIME || ext === '.xlsx') return 'spreadsheet';
  if (mime.startsWith('text/') || ['application/json', 'application/xml', 'application/csv'].includes(mime) || TEXT_EXT.has(ext)) return 'text';
  return null;
}

function clip(text: string, maxChars: number): { text: string; truncated: boolean } {
  const clean = text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return clean.length > maxChars ? { text: `${clean.slice(0, maxChars)}…`, truncated: true } : { text: clean, truncated: false };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([promise, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// ZIP mínimo (los .docx son archivos ZIP). Solo lee, y con límite de tamaño
// para que un archivo malicioso no llene la memoria.
// ---------------------------------------------------------------------------
export function readZipEntry(zip: Buffer, name: string, maxBytes = 20 * 1024 * 1024): Buffer | null {
  // Fin del directorio central: firma 0x06054b50, en los últimos 64 KB.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) return null;
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const entryName = zip.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (entryName !== name) continue;
    if (size > maxBytes || local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) return null;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compSize);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
    return null;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Texto de un .docx: párrafos, saltos y tabulaciones del cuerpo del documento. */
export function docxText(buffer: Buffer): string {
  const xml = readZipEntry(buffer, 'word/document.xml');
  if (!xml) throw new Error('No es un archivo de Word válido');
  const body = xml
    .toString('utf8')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '');
  return decodeXml(body);
}

async function pdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  try {
    const { text, totalPages } = await withTimeout(extractText(pdf, { mergePages: true }), 20_000, 'El PDF tardó demasiado en leerse');
    return { text, pages: totalPages };
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}

async function spreadsheetText(buffer: Buffer, maxChars: number): Promise<string> {
  if (buffer.length > MAX_SPREADSHEET_BYTES) throw new Error('El archivo de Excel es demasiado grande');
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const out: string[] = [];
  let length = 0;
  for (const sheet of wb.worksheets) {
    out.push(`Hoja: ${sheet.name}`);
    sheet.eachRow((row) => {
      if (length > maxChars) return;
      const values = (row.values as unknown[]).slice(1).map((v) => {
        if (v === null || v === undefined) return '';
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (typeof v === 'object') {
          const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
          return o.richText ? o.richText.map((t) => t.text).join('') : (o.text ?? String(o.result ?? ''));
        }
        return String(v);
      });
      const line = values.join(' | ');
      length += line.length;
      out.push(line);
    });
  }
  return out.join('\n');
}

function plainText(buffer: Buffer): string {
  const sample = buffer.subarray(0, 4096);
  if (sample.includes(0)) throw new Error('El archivo no es de texto');
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}

/** Extrae el texto de un documento. Devuelve null si el formato no se sabe leer. */
export async function extractDocument(buffer: Buffer, mimeType: string, filename?: string | null, maxChars = 12_000): Promise<ExtractedDocument | null> {
  const kind = documentKind(mimeType, filename);
  if (!kind) return null;
  switch (kind) {
    case 'pdf': {
      const { text, pages } = await pdfText(buffer);
      return { kind, pages, ...clip(text, maxChars) };
    }
    case 'word':
      return { kind, ...clip(docxText(buffer), maxChars) };
    case 'spreadsheet':
      return { kind, ...clip(await spreadsheetText(buffer, maxChars), maxChars) };
    case 'text':
      return { kind, ...clip(plainText(buffer), maxChars) };
  }
}

export interface StoredDocument {
  name: string;
  text: string;
  pages: number | null;
  truncated: boolean;
}

/** Archivo leído que quedó guardado en el campo `meta` de un mensaje. */
export function documentOf(m: { meta: string | null }): StoredDocument | null {
  if (!m.meta) return null;
  try {
    const d = (JSON.parse(m.meta) as { document?: StoredDocument }).document;
    return d && typeof d.text === 'string' ? d : null;
  } catch {
    return null;
  }
}
