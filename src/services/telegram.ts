import { Api } from 'grammy';
import { config } from '../config.js';

/** Downloads Telegram file (photo/voice/audio) to a buffer by its file_id. */
export async function downloadTelegramFile(api: Api, fileId: string): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new Error('Failed to retrieve Telegram file path.');
  const url = `https://api.telegram.org/file/bot${config.telegramBotToken}/${file.file_path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download Telegram file: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Detects the Telegram audio file format (for the input_audio.format field in OpenRouter)
 * by mime type or file name extension. Defaults to mp3.
 */
export function detectAudioFormat(audio: { mime_type?: string; file_name?: string }): string {
  const mime = (audio.mime_type || '').toLowerCase();
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('flac')) return 'flac';

  const ext = (audio.file_name || '').toLowerCase().split('.').pop() || '';
  const known = ['wav', 'mp3', 'aiff', 'aac', 'ogg', 'flac', 'm4a'];
  if (known.includes(ext)) return ext;

  return 'mp3';
}
