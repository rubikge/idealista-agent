import { Bot } from 'grammy';
import { MyContext, ApartmentData, UserDoc } from '../types.js';
import { config } from '../config.js';
import { findIdealistaUrl } from '../utils.js';
import { fetchIdealistaPage } from '../services/scraper.js';
import { extractApartmentData, generateApplicationMessage } from '../services/llm.js';
import { appendApartmentToSheet } from '../services/sheets.js';
import {
  getUserDoc,
  setPendingApartment,
  clearPendingApartment,
  setUserSession,
} from '../services/firestore.js';
import { CB, apartmentConfirmKeyboard } from './menu.js';

const PROFILE_CONVERSATION = 'setupProfile';

/** Скачивает файл Telegram (фото) в буфер. */
async function downloadTelegramFile(ctx: MyContext, fileId: string): Promise<Buffer> {
  const file = await ctx.api.getFile(fileId);
  if (!file.file_path) throw new Error('Не удалось получить путь к файлу Telegram.');
  const url = `https://api.telegram.org/file/bot${config.telegramBotToken}/${file.file_path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось скачать файл Telegram: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Форматирует карточку с распознанными данными квартиры. */
function formatApartmentCard(apt: ApartmentData): string {
  const lines = ['🏠 *Распознанные данные квартиры:*', ''];
  if (apt.title) lines.push(`*Объявление:* ${apt.title}`);
  if (apt.address) lines.push(`*Адрес / район:* ${apt.address}`);
  if (apt.price) lines.push(`*Цена:* ${apt.price} €/мес`);
  if (apt.rooms) lines.push(`*Комнаты:* ${apt.rooms}`);
  if (apt.area) lines.push(`*Площадь:* ${apt.area} м²`);
  if (apt.pricePerMeter) lines.push(`*Цена за м²:* ${apt.pricePerMeter} €/м²`);
  if (apt.floor) lines.push(`*Этаж:* ${apt.floor}`);
  if (apt.descriptionSummary) lines.push('', `_${apt.descriptionSummary}_`);
  if (apt.notes) lines.push('', `📝 *Комментарий:* ${apt.notes}`);
  return lines.join('\n');
}

/** Проверяет, что профиль настроен; иначе подсказывает запустить /profile. */
function requireProfile(userDoc: UserDoc | null): userDoc is UserDoc {
  return !!(userDoc && userDoc.profile && userDoc.spreadsheetId);
}

/**
 * Общий конвейер обработки объявления: извлечение данных -> генерация письма ->
 * сохранение в ожидание подтверждения -> показ карточки с кнопками.
 */
/**
 * Запускает долгую операцию в фоне, не блокируя ответ на вебхук Telegram.
 * Скрапинг Idealista через Firecrawl занимает ~минуту — если ждать его прямо
 * в обработчике, вебхук отвалится по таймауту и Telegram будет бесконечно
 * ретраить один и тот же апдейт. Поэтому отвечаем Telegram сразу, а работу
 * доделываем отдельно (требует CPU-always-allocated на Cloud Run).
 */
function runInBackground(label: string, fn: () => Promise<void>): void {
  fn().catch((err) => {
    console.error(`Фоновая задача «${label}» завершилась с ошибкой:`, err);
  });
}

async function processListing(
  ctx: MyContext,
  chatId: number,
  userDoc: UserDoc,
  input: { text?: string; imageBuffer?: Buffer; mimeType?: string; url?: string },
  existingNotes?: string
): Promise<void> {
  const status = await ctx.reply('🔎 Распознаю объявление и составляю письмо, это может занять до минуты…');

  try {
    // Если на вход дана только ссылка — сперва скачиваем страницу через Firecrawl.
    let listingInput = input;
    if (input.url && !input.text && !input.imageBuffer) {
      const pageContent = await fetchIdealistaPage(input.url);
      if (!pageContent) {
        await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});
        await ctx.reply(
          '⚠️ Не удалось загрузить страницу объявления.\n\nПожалуйста, пришлите *скриншот* объявления или *скопируйте и пришлите текст* объявления — я распознаю их.',
          { parse_mode: 'Markdown' }
        );
        return;
      }
      // Firecrawl возвращает чистый markdown; обрезаем под лимиты Gemini.
      listingInput = { text: pageContent.slice(0, 100_000), url: input.url };
    }

    const apartment = await extractApartmentData(listingInput);
    if (input.url) apartment.url = input.url;
    if (existingNotes) apartment.notes = existingNotes;

    const draftedMessage = await generateApplicationMessage(userDoc.profile!, apartment);
    apartment.draftedMessage = draftedMessage;

    await setPendingApartment(chatId, apartment);

    // Удаляем статусное сообщение
    await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});

    await ctx.reply(formatApartmentCard(apartment), { parse_mode: 'Markdown' });
    await ctx.reply(
      `✉️ *Черновик письма арендодателю (español):*\n\n${draftedMessage}`,
      { parse_mode: 'Markdown', reply_markup: apartmentConfirmKeyboard() }
    );
  } catch (err: any) {
    console.error('Ошибка обработки объявления:', err);
    await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});
    await ctx.reply(
      '❌ Не удалось распознать объявление. Попробуйте прислать более чёткий скриншот или скопированный текст объявления.'
    );
  }
}

/** Регистрирует все обработчики команд, сообщений и колбэков. */
export function registerHandlers(bot: Bot<MyContext>): void {
  // /start
  bot.command('start', async (ctx) => {
    const chatId = ctx.chat.id;
    const userDoc = await getUserDoc(chatId);
    if (requireProfile(userDoc)) {
      await ctx.reply(
        '👋 С возвращением! Пришлите мне ссылку на объявление с idealista, скриншот или скопированный текст — я распознаю квартиру, составлю письмо на испанском и добавлю её в вашу таблицу.\n\n/profile — изменить профиль\n/help — помощь'
      );
      return;
    }
    await ctx.reply(
      '👋 Привет! Я помогу вести поиск квартиры на idealista: распознаю объявления, составлю сопроводительные письма на испанском и сохраню всё в Google Таблицу.\n\nДля начала давайте настроим ваш профиль арендатора.'
    );
    await ctx.conversation.enter(PROFILE_CONVERSATION);
  });

  // /profile — (пере)настройка профиля
  bot.command('profile', async (ctx) => {
    const userDoc = await getUserDoc(ctx.chat.id);
    if (requireProfile(userDoc)) {
      const p = userDoc.profile!;
      await ctx.reply(
        `📋 *Ваш текущий профиль:*\n\n` +
          `👥 Проживающих: ${p.tenantsCount || '—'}\n` +
          `💍 Отношения: ${p.relationship || '—'}\n` +
          `💼 Работа: ${p.employment || '—'}\n` +
          `💰 Доход: ${p.income || '—'}\n` +
          `🐶 Животные: ${p.pets || '—'}\n` +
          `📅 Заселение: ${p.moveInDate || '—'}\n` +
          `✍️ Доп.: ${p.additionalInfo || '—'}\n\n` +
          `Запускаю настройку заново — можете обновить ответы.`,
        { parse_mode: 'Markdown' }
      );
    }
    await ctx.conversation.enter(PROFILE_CONVERSATION);
  });

  // /help
  bot.command('help', async (ctx) => {
    await ctx.reply(
      '🤖 *Как пользоваться ботом:*\n\n' +
        '1. /profile — настройте профиль арендатора (один раз) и привяжите Google Таблицу.\n' +
        '2. Пришлите *ссылку* на объявление idealista, *скриншот* или *скопированный текст*.\n' +
        '3. Я распознаю данные и составлю письмо арендодателю на испанском.\n' +
        '4. Нажмите «Добавить в таблицу», чтобы сохранить квартиру.\n\n' +
        'Команды: /start, /profile, /help, /cancel (отмена опроса).',
      { parse_mode: 'Markdown' }
    );
  });

  // Колбэк: добавить квартиру в таблицу
  bot.callbackQuery(CB.ADD, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();

    const userDoc = await getUserDoc(chatId);
    const apartment = userDoc?.session?.pendingApartment;
    if (!apartment || !userDoc?.spreadsheetId) {
      await ctx.answerCallbackQuery({ text: 'Нет активной квартиры для добавления.' });
      return;
    }

    await ctx.answerCallbackQuery({ text: 'Добавляю в таблицу…' });
    await ctx.editMessageReplyMarkup().catch(() => {});

    try {
      await appendApartmentToSheet(userDoc.spreadsheetId, apartment);
      await clearPendingApartment(chatId);
      await ctx.reply('✅ Квартира успешно добавлена в таблицу!');
    } catch (err: any) {
      console.error('Ошибка добавления в таблицу:', err);
      await ctx.reply(
        `❌ Не удалось добавить квартиру в таблицу.\n\n${err.message}\n\nУбедитесь, что сервисному аккаунту выданы права редактора.`
      );
    }
  });

  // Колбэк: добавить комментарий к квартире
  bot.callbackQuery(CB.NOTE, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();

    const userDoc = await getUserDoc(chatId);
    const apartment = userDoc?.session?.pendingApartment;
    if (!apartment) {
      await ctx.answerCallbackQuery({ text: 'Нет активной квартиры.' });
      return;
    }

    await setUserSession(chatId, { state: 'AWAITING_NOTE', pendingApartment: apartment });
    await ctx.answerCallbackQuery();
    await ctx.reply('📝 Пришлите текст комментария, который нужно сохранить вместе с квартирой.');
  });

  // Колбэк: отмена
  bot.callbackQuery(CB.CANCEL, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();
    await clearPendingApartment(chatId);
    await ctx.answerCallbackQuery({ text: 'Отменено.' });
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply('❌ Добавление квартиры отменено.');
  });

  // Фото (скриншот объявления)
  bot.on('message:photo', async (ctx) => {
    const chatId = ctx.chat.id;
    const userDoc = await getUserDoc(chatId);
    if (!requireProfile(userDoc)) {
      await ctx.reply('Сначала настройте профиль командой /profile.');
      return;
    }

    try {
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      const imageBuffer = await downloadTelegramFile(ctx, largest.file_id);
      // Распознавание через Gemini может выйти за таймаут вебхука — уводим в фон.
      runInBackground('listing-from-photo', () =>
        processListing(ctx, chatId, userDoc, { imageBuffer, mimeType: 'image/jpeg' })
      );
    } catch (err: any) {
      console.error('Ошибка обработки фото:', err);
      await ctx.reply('❌ Не удалось обработать изображение. Попробуйте ещё раз.');
    }
  });

  // Текстовые сообщения (ссылка / комментарий / скопированный текст объявления)
  bot.on('message:text', async (ctx) => {
    const chatId = ctx.chat.id;
    const text = ctx.message.text.trim();

    // Игнорируем неизвестные команды здесь (известные перехвачены выше)
    if (text.startsWith('/')) {
      await ctx.reply('Неизвестная команда. Наберите /help для списка команд.');
      return;
    }

    const userDoc = await getUserDoc(chatId);
    if (!requireProfile(userDoc)) {
      await ctx.reply('Сначала настройте профиль командой /profile.');
      return;
    }

    // 1. Ожидаем комментарий к ранее распознанной квартире
    if (userDoc.session?.state === 'AWAITING_NOTE' && userDoc.session.pendingApartment) {
      const apartment = { ...userDoc.session.pendingApartment, notes: text };
      await setPendingApartment(chatId, apartment);
      await ctx.reply(formatApartmentCard(apartment), { parse_mode: 'Markdown' });
      await ctx.reply('Комментарий сохранён. Добавить квартиру в таблицу?', {
        reply_markup: apartmentConfirmKeyboard(),
      });
      return;
    }

    // 2. Сообщение содержит ссылку на idealista.
    // Скрапинг страницы идёт в фоне (см. runInBackground) — иначе вебхук отвалится.
    const url = findIdealistaUrl(text);
    if (url) {
      runInBackground('listing-from-url', () =>
        processListing(ctx, chatId, userDoc, { url })
      );
      return;
    }

    // 3. Достаточно длинный текст — считаем его скопированным объявлением
    if (text.length > 80) {
      runInBackground('listing-from-text', () =>
        processListing(ctx, chatId, userDoc, { text })
      );
      return;
    }

    // 4. Иначе — подсказка
    await ctx.reply(
      'Пришлите ссылку на объявление idealista, скриншот или скопированный текст объявления. /help — помощь.'
    );
  });
}
