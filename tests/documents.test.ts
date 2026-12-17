import { describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { expect } from './expect.js';
import { documentKind, documentOf, extractDocument, readZipEntry } from '../src/lib/documents.js';
import { makeDocx, makePdf, makeZip } from './fixtures.js';

describe('lectura de archivos que envían los clientes', () => {
  it('reconoce el tipo por el formato o por la extensión', () => {
    expect(documentKind('application/pdf')).toBe('pdf');
    expect(documentKind('application/octet-stream', 'Cotización.PDF')).toBe('pdf');
    expect(documentKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('word');
    expect(documentKind('application/octet-stream', 'precios.xlsx')).toBe('spreadsheet');
    expect(documentKind('text/csv; charset=utf-8')).toBe('text');
    expect(documentKind('application/zip', 'fotos.zip')).toBeNull();
    expect(documentKind('application/msword', 'viejo.doc')).toBeNull();
  });

  it('lee el texto de un PDF', async () => {
    const doc = await extractDocument(makePdf(['Cotizacion 2027', 'Nevera No Frost: 1.899.000']), 'application/pdf', 'cotizacion.pdf');
    expect(doc?.kind).toBe('pdf');
    expect(doc?.pages).toBe(1);
    expect(doc?.text).toContain('Cotizacion 2027');
    expect(doc?.text).toContain('Nevera No Frost');
  });

  it('lee un Word (.docx), comprimido o no', async () => {
    for (const compress of [true, false]) {
      const doc = await extractDocument(makeDocx(['Pedido para Chiquinquirá', 'Envío a domicilio & factura'], compress), 'application/octet-stream', 'pedido.docx');
      expect(doc?.kind).toBe('word');
      expect(doc?.text).toContain('Pedido para Chiquinquirá');
      expect(doc?.text).toContain('Envío a domicilio & factura');
    }
  });

  it('lee un Excel (.xlsx) hoja por hoja', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Precios');
    ws.addRow(['Producto', 'Precio']);
    ws.addRow(['Freidora de aire', 349000]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const doc = await extractDocument(buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'precios.xlsx');
    expect(doc?.text).toContain('Hoja: Precios');
    expect(doc?.text).toContain('Freidora de aire | 349000');
  });

  it('lee texto y CSV, y recorta los archivos largos', async () => {
    const doc = await extractDocument(Buffer.from(`﻿nombre,ciudad\n${'Ana,Tunja\n'.repeat(500)}`), 'text/csv', 'lista.csv', 200);
    expect(doc?.text.startsWith('nombre,ciudad')).toBe(true);
    expect(doc?.truncated).toBe(true);
    expect(doc!.text.length).toBeLessThanOrEqual(201);
  });

  it('rechaza binarios disfrazados de texto y formatos desconocidos', async () => {
    let error = '';
    try {
      await extractDocument(Buffer.from([0x50, 0x4b, 0x00, 0x01, 0x02]), 'text/plain', 'raro.txt');
    } catch (err) {
      error = (err as Error).message;
    }
    expect(error).toContain('no es de texto');
    expect(await extractDocument(Buffer.from('hola'), 'application/zip', 'a.zip')).toBeNull();
  });

  it('no infla archivos ZIP más allá del límite', () => {
    const bomb = makeZip({ 'word/document.xml': 'a'.repeat(200_000) });
    expect(readZipEntry(bomb, 'word/document.xml', 1000)).toBeNull();
    expect(readZipEntry(bomb, 'no-existe.xml')).toBeNull();
  });

  it('recupera el archivo guardado en un mensaje', () => {
    expect(documentOf({ meta: JSON.stringify({ document: { name: 'a.pdf', text: 'hola', pages: 1, truncated: false } }) })?.name).toBe('a.pdf');
    expect(documentOf({ meta: JSON.stringify({ quickReplies: ['1'] }) })).toBeNull();
    expect(documentOf({ meta: '{roto' })).toBeNull();
  });
});
