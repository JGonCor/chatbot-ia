import ExcelJS from 'exceljs';
import { normalize } from '../lib/text.js';
import type { Product, ProductInput } from './repository.js';

/** Encabezados aceptados (español / inglés) para cada campo. */
const HEADER_ALIASES: Record<keyof ProductInput, string[]> = {
  sku: ['sku', 'codigo', 'referencia', 'ref', 'id producto', 'code'],
  name: ['nombre', 'name', 'producto', 'product', 'titulo', 'title'],
  category: ['categoria', 'category', 'linea', 'tipo'],
  brand: ['marca', 'brand', 'fabricante'],
  price: ['precio', 'price', 'valor', 'precio contado'],
  currency: ['moneda', 'currency', 'divisa'],
  description: ['descripcion', 'description', 'detalle', 'caracteristicas', 'especificaciones'],
  tags: ['etiquetas', 'tags', 'palabras clave', 'keywords', 'sinonimos'],
  image: ['imagen', 'image', 'foto', 'img', 'imagen url', 'image url'],
  url: ['url', 'enlace', 'link', 'pagina'],
  available: ['disponible', 'available', 'stock', 'existencia', 'en stock'],
  active: ['activo', 'active', 'publicado', 'visible'],
};

function mapHeader(header: string): keyof ProductInput | null {
  const h = normalize(header);
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(h)) return field as keyof ProductInput;
  }
  return null;
}

/** Parser CSV con soporte de comillas, detecta coma o punto y coma como separador. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field.trim() === '') {
      field = '';
      inQuotes = true;
    }
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function rowsToProducts(rows: string[][]): { items: ProductInput[]; unknownHeaders: string[] } {
  const [header, ...data] = rows;
  if (!header) return { items: [], unknownHeaders: [] };
  const mapping = header.map(mapHeader);
  if (!mapping.includes('name')) throw new Error('El archivo debe tener una columna "nombre" (o "name").');
  const unknownHeaders = header.filter((_, i) => mapping[i] === null);
  const items = data.map((cells) => {
    const item: Record<string, string> = {};
    mapping.forEach((field, i) => {
      if (field) item[field] = (cells[i] ?? '').trim();
    });
    return item as unknown as ProductInput;
  });
  return { items, unknownHeaders };
}

async function xlsxToRows(buffer: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = wb.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) {
      const cell = row.getCell(c);
      const v = cell.value;
      let text: string;
      if (v === null || v === undefined) text = '';
      else if (typeof v === 'object' && 'text' in v) text = String((v as { text: unknown }).text);
      else if (typeof v === 'object' && 'result' in v) text = String((v as { result: unknown }).result ?? '');
      else if (typeof v === 'object' && 'richText' in v) text = (v as { richText: { text: string }[] }).richText.map((r) => r.text).join('');
      else text = String(v);
      values.push(text);
    }
    rows.push(values);
  });
  return rows;
}

export async function parseCatalogFile(buffer: Buffer, filename: string): Promise<{ items: ProductInput[]; unknownHeaders: string[] }> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx')) return rowsToProducts(await xlsxToRows(buffer));
  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) return rowsToProducts(parseCsv(buffer.toString('utf8')));
  if (lower.endsWith('.json')) {
    const data = JSON.parse(buffer.toString('utf8')) as unknown;
    if (!Array.isArray(data)) throw new Error('El JSON debe ser una lista de productos.');
    return { items: data as ProductInput[], unknownHeaders: [] };
  }
  throw new Error('Formato no soportado. Usa .xlsx, .csv o .json');
}

const CSV_COLUMNS: (keyof Product)[] = ['sku', 'name', 'category', 'brand', 'price', 'currency', 'description', 'tags', 'image', 'url', 'available', 'active'];
const CSV_HEADERS = ['sku', 'nombre', 'categoria', 'marca', 'precio', 'moneda', 'descripcion', 'etiquetas', 'imagen', 'url', 'disponible', 'activo'];

export function productsToCsv(products: Product[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'si' : 'no') : String(v);
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [CSV_HEADERS.join(',')];
  for (const p of products) lines.push(CSV_COLUMNS.map((c) => esc(p[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
