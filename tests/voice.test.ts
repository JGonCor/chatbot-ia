import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { aiSchema } from '../src/settings/schema.js';
import { isOgg, linksOf, pcmToWav, resolveVoice, speakableText, toOggOpus } from '../src/ai/voice.js';

const ai = (over: Record<string, unknown>) => aiSchema.parse(over);

describe('respuesta con voz: configuración', () => {
  it('Automático usa la clave del proveedor principal solo si es OpenAI o Gemini', () => {
    expect(resolveVoice(ai({ provider: 'openai', apiKeys: { openai: 'sk-1' } }))?.provider).toBe('openai');
    expect(resolveVoice(ai({ provider: 'gemini', apiKeys: { gemini: 'g-1' } }))?.voice).toBe('Kore');
    expect(resolveVoice(ai({ provider: 'anthropic', apiKeys: { anthropic: 'a-1', openai: 'sk-1' } }))).toBeNull();
    expect(resolveVoice(ai({ provider: 'openai' }))).toBeNull();
  });

  it('un servicio elegido usa su propia clave, y ElevenLabs la suya', () => {
    expect(resolveVoice(ai({ provider: 'anthropic', apiKeys: { openai: 'sk-1' }, voice: { provider: 'openai' } }))?.apiKey).toBe('sk-1');
    expect(resolveVoice(ai({ provider: 'anthropic', voice: { provider: 'elevenlabs' } }))).toBeNull();
    const el = resolveVoice(ai({ provider: 'anthropic', voice: { provider: 'elevenlabs', apiKey: 'xi-1', voice: 'abc' } }));
    expect(el?.voice).toBe('abc');
    expect(el?.model).toBe('eleven_flash_v2_5');
    expect(resolveVoice(ai({ provider: 'openai', apiKeys: { openai: 'sk-1' }, voice: { provider: 'none' } }))).toBeNull();
  });
});

describe('respuesta con voz: texto y audio', () => {
  it('lee el texto sin Markdown ni enlaces, y deja los enlaces aparte', () => {
    const reply = 'La **Nevera No Frost** cuesta $1.899.000 ✅. Mírala aquí: https://tienda.co/nevera.';
    expect(speakableText(reply)).toBe('La Nevera No Frost cuesta $1.899.000 . Mírala aquí:');
    expect(linksOf(reply)).toEqual(['https://tienda.co/nevera']);
  });

  it('arma un WAV válido a partir de PCM', () => {
    const wav = pcmToWav(Buffer.alloc(4800), 24000);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.length).toBe(4844);
  });

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  it('convierte audio a nota de voz de WhatsApp (OGG/Opus) con ffmpeg', { skip: !hasFfmpeg && 'ffmpeg no está instalado' }, async () => {
    const pcm = Buffer.alloc(24000 * 2);
    for (let i = 0; i < 24000; i++) pcm.writeInt16LE(Math.round(Math.sin((i / 24000) * 2 * Math.PI * 440) * 8000), i * 2);
    const ogg = await toOggOpus(pcmToWav(pcm));
    expect(isOgg(ogg)).toBe(true);
    expect(ogg.toString('latin1')).toContain('OpusHead');
  });
});
