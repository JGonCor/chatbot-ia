import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { openBaileysAuth } from '../src/channels/baileys-auth.js';
import { chatJid, formatPairingCode, isIgnoredJid, normalizePairingPhone, parseMessage, phoneFromJid } from '../src/channels/baileys-parse.js';
import { migrations } from '../src/db/migrations.js';

describe('WhatsApp con Baileys: identificadores', () => {
  it('prefiere el número cuando WhatsApp entrega un identificador anónimo (@lid)', () => {
    expect(chatJid({ remoteJid: '123456789012345@lid', remoteJidAlt: '573001234567@s.whatsapp.net' })).toBe('573001234567@s.whatsapp.net');
    expect(chatJid({ remoteJid: '573001234567@s.whatsapp.net' })).toBe('573001234567@s.whatsapp.net');
    expect(chatJid({ remoteJid: '573001234567:12@s.whatsapp.net' })).toBe('573001234567@s.whatsapp.net');
    expect(chatJid({ remoteJid: '123456789012345@lid' })).toBe('123456789012345@lid');
  });

  it('saca el teléfono solo de identificadores con número', () => {
    expect(phoneFromJid('573001234567@s.whatsapp.net')).toBe('573001234567');
    expect(phoneFromJid('123456789012345@lid')).toBeNull();
  });

  it('ignora grupos, estados, difusiones y canales', () => {
    expect(isIgnoredJid('120363000000000000@g.us')).toBe(true);
    expect(isIgnoredJid('status@broadcast')).toBe(true);
    expect(isIgnoredJid('1234@broadcast')).toBe(true);
    expect(isIgnoredJid('120363000000000000@newsletter')).toBe(true);
    expect(isIgnoredJid('573001234567@s.whatsapp.net')).toBe(false);
    expect(isIgnoredJid('123456789012345@lid')).toBe(false);
  });
});

describe('WhatsApp con Baileys: mensajes', () => {
  it('lee texto, imágenes, notas de voz, documentos y ubicaciones', () => {
    expect(parseMessage({ message: { conversation: 'Hola' } })).toEqual({ type: 'text', text: 'Hola', media: null });
    expect(parseMessage({ message: { extendedTextMessage: { text: 'Mira https://x.co' } } })?.text).toBe('Mira https://x.co');
    const img = parseMessage({ message: { imageMessage: { caption: '¿Tienen esta?', mimetype: 'image/jpeg', fileLength: 2048 } } });
    expect(img).toEqual({ type: 'image', text: '¿Tienen esta?', media: { kind: 'image', mimeType: 'image/jpeg', filename: null, size: 2048 } });
    const ptt = parseMessage({ message: { audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus' } } });
    expect(ptt?.type).toBe('audio');
    expect(ptt?.media?.kind).toBe('audio');
    const doc = parseMessage({ message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: 'cotizacion.pdf', mimetype: 'application/pdf', caption: 'Revisa esto' } } } } });
    expect(doc).toEqual({ type: 'document', text: 'Revisa esto', media: { kind: 'document', mimeType: 'application/pdf', filename: 'cotizacion.pdf', size: null } });
    const loc = parseMessage({ message: { locationMessage: { degreesLatitude: 5.6, degreesLongitude: -73.8, name: 'Tienda' } } });
    expect(loc?.type).toBe('location');
    expect(loc?.text).toContain('5.6');
  });

  it('abre los mensajes temporales y de una sola vista', () => {
    expect(parseMessage({ message: { ephemeralMessage: { message: { conversation: 'Temporal' } } } })?.text).toBe('Temporal');
    expect(parseMessage({ message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/png' } } } } })?.type).toBe('image');
  });

  it('no responde a reacciones ni avisos del sistema', () => {
    expect(parseMessage({ message: { reactionMessage: { text: '👍' } } })).toBeNull();
    expect(parseMessage({ message: { protocolMessage: { type: 0 } } })).toBeNull();
    expect(parseMessage({ message: null })).toBeNull();
  });
});

describe('WhatsApp con Baileys: vinculación por código', () => {
  it('acepta el número con indicativo en varios formatos', () => {
    expect(normalizePairingPhone('+57 300 123 4567')).toBe('573001234567');
    expect(normalizePairingPhone('0057-300-123-4567')).toBe('573001234567');
  });

  it('rechaza números incompletos', () => {
    let error = '';
    try {
      normalizePairingPhone('300 123');
    } catch (err) {
      error = (err as Error).message;
    }
    expect(error).toContain('indicativo');
  });

  it('muestra el código como lo pide WhatsApp', () => {
    expect(formatPairingCode('abcd1234')).toBe('ABCD-1234');
  });
});

describe('WhatsApp con Baileys: sesión guardada', () => {
  it('guarda las credenciales y llaves en SQLite y las recupera al reiniciar', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-'));
    const file = path.join(dir, 'sesion.db');
    const first = await openBaileysAuth(file);
    const noise = Buffer.from(first.state.creds.noiseKey.public).toString('hex');
    first.state.creds.registered = true;
    await first.saveCreds();
    await first.state.keys.set({ 'pre-key': { '1': { public: new Uint8Array([1, 2, 3]), private: new Uint8Array([4, 5, 6]) } } });
    first.close();

    const again = await openBaileysAuth(file);
    expect(Buffer.from(again.state.creds.noiseKey.public).toString('hex')).toBe(noise);
    expect(again.state.creds.registered).toBe(true);
    const keys = await again.state.keys.get('pre-key', ['1', '2']);
    expect(Array.from(keys['1']!.public)).toEqual([1, 2, 3]);
    expect(keys['2']).toBe(undefined);
    await again.state.keys.set({ 'pre-key': { '1': null } });
    expect((await again.state.keys.get('pre-key', ['1']))['1']).toBe(undefined);
    again.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('migración de los chats de la versión con Chromium', () => {
  it('renombra los chats @c.us al formato nuevo sin duplicar', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE conversations (id INTEGER PRIMARY KEY, channel TEXT, external_id TEXT, UNIQUE (channel, external_id))');
    db.exec(`INSERT INTO conversations (channel, external_id) VALUES
      ('whatsapp', '573001234567@c.us'), ('whatsapp', '573009999999@c.us'), ('whatsapp', '573009999999@s.whatsapp.net'),
      ('whatsapp', '573005555555'), ('web', 'v_abc@c.us')`);
    db.exec(migrations.find((m) => m.version === 2)!.sql);
    const ids = (db.prepare('SELECT external_id FROM conversations ORDER BY id').all() as { external_id: string }[]).map((r) => r.external_id);
    expect(ids).toEqual(['573001234567@s.whatsapp.net', '573009999999@c.us', '573009999999@s.whatsapp.net', '573005555555', 'v_abc@c.us']);
  });
});
