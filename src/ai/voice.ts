import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { uploadsDir } from '../env.js';
import { HttpError, fetchJson, withRetry } from '../lib/retry.js';
import type { AiSettings } from '../settings/schema.js';

/**
 * Respuestas con voz: convierte el texto ya aprobado por los filtros en una nota de voz.
 * Solo se usa cuando el cliente envió una nota de voz y hay un servicio de voz disponible.
 */

export type VoiceProviderId = 'openai' | 'gemini' | 'elevenlabs';

export const VOICE_DEFAULTS: Record<VoiceProviderId, { model: string; voice: string; label: string }> = {
  openai: { model: 'gpt-4o-mini-tts', voice: 'coral', label: 'OpenAI' },
  gemini: { model: 'gemini-3.8-flash-tts', voice: 'Kore', label: 'Google Gemini' },
  // "George": voz de ejemplo de la documentación de ElevenLabs; los modelos multilingües hablan español.
  elevenlabs: { model: 'eleven_flash_v2_5', voice: 'JBFqnCBsd6RMkjVDRZzb', label: 'ElevenLabs' },
};

const BASE_URLS: Record<VoiceProviderId, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  elevenlabs: 'https://api.elevenlabs.io/v1',
};

/** Carpeta pública de las notas de voz del bot (nombres aleatorios, para el chat web y WhatsApp). */
export const voiceDir = path.join(uploadsDir, 'voice');
fs.mkdirSync(voiceDir, { recursive: true });

/** Textos más largos que esto se envían escritos: un audio largo es incómodo de escuchar. */
export const VOICE_MAX_CHARS = 1200;

export interface VoiceConfig {
  provider: VoiceProviderId;
  apiKey: string;
  model: string;
  voice: string;
  baseUrl: string;
}

/** Servicio de voz que se usará según la configuración (o null: se responde en texto). */
export function resolveVoice(ai: AiSettings): VoiceConfig | null {
  const v = ai.voice;
  if (v.provider === 'none') return null;
  const provider: VoiceProviderId | null = v.provider === 'auto' ? (ai.provider === 'openai' || ai.provider === 'gemini' ? ai.provider : null) : v.provider;
  if (!provider) return null;
  const apiKey = provider === 'elevenlabs' ? v.apiKey : (provider === ai.provider ? ai.apiKey : '') || ai.apiKeys[provider] || '';
  if (!apiKey) return null;
  // Con Automático se respeta la URL base del proveedor principal (proxy).
  const baseUrl = (provider === ai.provider && ai.baseUrl) || BASE_URLS[provider];
  return { provider, apiKey, model: v.model || VOICE_DEFAULTS[provider].model, voice: v.voice || VOICE_DEFAULTS[provider].voice, baseUrl: baseUrl.replace(/\/$/, '') };
}

/** Texto para leer en voz alta: sin Markdown, sin enlaces (esos van escritos) y sin emojis. */
export function speakableText(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_~`#>]+/g, '')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Enlaces de la respuesta, que se envían escritos junto al audio. */
export function linksOf(text: string): string[] {
  return [...new Set(text.match(/https?:\/\/[^\s<>()]+/g)?.map((u) => u.replace(/[.,;:!?*)]+$/, '')) ?? [])];
}

export const isOgg = (b: Buffer) => b.length > 4 && b.subarray(0, 4).toString('latin1') === 'OggS';

/** Envuelve audio PCM de 16 bits (mono) en un WAV. */
export function pcmToWav(pcm: Buffer, sampleRate = 24_000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Convierte cualquier audio a nota de voz de WhatsApp (OGG/Opus) con ffmpeg. */
export function toOggOpus(input: Buffer, timeoutMs = 30_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', 'pipe:1']);
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), timeoutMs);
    ff.stdout.on('data', (c: Buffer) => out.push(c));
    ff.stderr.on('data', (c: Buffer) => (err += c.toString()));
    ff.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? 'ffmpeg no está instalado en el servidor' : e.message));
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(out);
      if (code === 0 && isOgg(buf)) resolve(buf);
      else reject(new Error(`No se pudo convertir el audio: ${err.trim().slice(0, 200) || `código ${code}`}`));
    });
    ff.stdin.on('error', () => undefined);
    ff.stdin.end(input);
  });
}

async function fetchAudio(url: string, init: RequestInit): Promise<Buffer> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let detail = body.slice(0, 200);
    try {
      const j = JSON.parse(body) as { error?: { message?: string } | string; detail?: { message?: string } | string };
      detail = (typeof j.error === 'string' ? j.error : j.error?.message) ?? (typeof j.detail === 'string' ? j.detail : j.detail?.message) ?? detail;
    } catch {
      /* no es JSON */
    }
    throw new HttpError(`El servicio de voz respondió ${res.status}: ${detail}`, res.status);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeRaw(cfg: VoiceConfig, text: string, language: string): Promise<Buffer> {
  switch (cfg.provider) {
    case 'openai':
      return fetchAudio(`${cfg.baseUrl}/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model,
          voice: cfg.voice,
          input: text,
          response_format: 'opus',
          ...(cfg.model.startsWith('tts-1') ? {} : { instructions: `Habla en ${language}, con tono amable, natural y cercano, como un asesor de atención al cliente.` }),
        }),
      });
    case 'elevenlabs':
      return fetchAudio(`${cfg.baseUrl}/text-to-speech/${encodeURIComponent(cfg.voice)}?output_format=opus_48000_64`, {
        method: 'POST',
        headers: { 'xi-api-key': cfg.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model_id: cfg.model }),
      });
    case 'gemini': {
      const data = await fetchJson<{ candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] }>(
        `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } } },
          }),
          timeoutMs: 60_000,
        },
      );
      const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!part?.data) throw new Error('Gemini no devolvió audio');
      const audio = Buffer.from(part.data, 'base64');
      // Los modelos 3.8 entregan WAV; los anteriores, PCM sin cabecera (audio/L16;rate=24000).
      const rate = Number(/rate=(\d+)/.exec(part.mimeType ?? '')?.[1]) || 24_000;
      return audio.subarray(0, 4).toString('latin1') === 'RIFF' ? audio : pcmToWav(audio, rate);
    }
  }
}

export interface VoiceNote {
  filePath: string;
  publicPath: string;
  mimeType: string;
}

/** Genera la nota de voz y la guarda en la carpeta pública. */
export async function synthesizeVoiceNote(cfg: VoiceConfig, text: string, language = 'español'): Promise<VoiceNote> {
  const spoken = speakableText(text);
  if (!spoken) throw new Error('No hay texto para leer');
  const raw = await withRetry(() => synthesizeRaw(cfg, spoken, language), { retries: 1 });
  const ogg = isOgg(raw) ? raw : await toOggOpus(raw);
  const name = `${new Date().toISOString().slice(0, 10)}-${randomUUID()}.ogg`;
  const filePath = path.join(voiceDir, name);
  fs.writeFileSync(filePath, ogg);
  return { filePath, publicPath: `/media/voice/${name}`, mimeType: 'audio/ogg; codecs=opus' };
}
