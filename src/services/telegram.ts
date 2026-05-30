import { Api } from 'grammy';
import { config } from '../config.js';

/** Скачивает файл Telegram (фото/голос/аудио) в буфер по его file_id. */
export async function downloadTelegramFile(api: Api, fileId: string): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new Error('Не удалось получить путь к файлу Telegram.');
  const url = `https://api.telegram.org/file/bot${config.telegramBotToken}/${file.file_path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось скачать файл Telegram: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Определяет формат аудио-файла Telegram (для поля input_audio.format в OpenRouter)
 * по mime-типу или расширению имени файла. По умолчанию — mp3.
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
