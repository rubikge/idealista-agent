import { MyConversation, MyConversationContext, UserProfile } from '../types.js';
import { getUserDoc, saveUserProfile } from '../services/firestore.js';
import { summarizeProfile, transcribeProfileAudio } from '../services/llm.js';
import { downloadTelegramFile, detectAudioFormat } from '../services/telegram.js';
import { extractSpreadsheetId } from '../utils.js';
import { config } from '../config.js';

const PROFILE_INTRO = `🏡 *Настройка профиля арендатора*

Расскажите о себе одним сообщением — *текстом или голосом* 🎙. Эту информацию я использую, чтобы составлять вежливые убедительные письма арендодателям на испанском под каждую квартиру.

Что полезно упомянуть:
• кто будет проживать (сколько человек, кем приходитесь);
• работа и тип контракта (особенно ценится *contrato indefinido*);
• подтверждаемый доход;
• домашние животные (или их отсутствие);
• желаемая дата заселения и срок аренды;
• всё остальное, что говорит в вашу пользу (некурящие, чистоплотные, готовы дать выписки и т.п.).

_Отправьте всё это одним сообщением. Для отмены — /cancel._`;

/** Запрашивает у пользователя ссылку на Google Таблицу (текстом, с /cancel). */
async function askSpreadsheet(
  conversation: MyConversation,
  ctx: MyConversationContext
): Promise<string> {
  const serviceAccountEmail =
    config.googleSheetsEmail || 'bot-sheets-writer@your-project.iam.gserviceaccount.com';
  const prompt = `📊 *Привязка Google Таблицы*

1. Создайте Google Таблицу на вашем Google Диске.
2. Дайте права *Редактора (Editor)* техническому email-адресу:

\`${serviceAccountEmail}\`

3. Пришлите мне *ссылку* на эту таблицу.`;

  await ctx.reply(prompt, { parse_mode: 'Markdown' });

  while (true) {
    const next = await conversation.waitFor('message:text');
    const text = next.message.text?.trim() || '';
    console.log(`[askSpreadsheet] Получено сообщение: ${text.substring(0, 50)}...`);

    if (text === '/cancel') {
      await ctx.reply('❌ Настройка отменена. Вернуться к ней можно командой /profile.');
      throw new Error('CONVERSATION_CANCELLED');
    }

    const id = extractSpreadsheetId(text);
    if (id) {
      console.log(`[askSpreadsheet] Успешно извлечён ID таблицы: ${id}`);
      return id;
    }

    console.log('[askSpreadsheet] Ссылка не распознана.');

    await ctx.reply(
      '❌ Не удалось распознать ссылку на Google Таблицу. Ссылка должна быть вида `https://docs.google.com/spreadsheets/d/.../edit`. Пришлите ещё раз или /cancel.',
      { parse_mode: 'Markdown' }
    );
  }
}

/**
 * Сценарий заполнения профиля: единый блок-вопрос, приём текста или голоса,
 * суммаризация в два блока и сохранение БЕЗ подтверждения. Правки — через /profile.
 */
export async function setupProfileConversation(
  conversation: MyConversation,
  ctx: MyConversationContext
) {
  try {
    const chatId = ctx.chat?.id;
    if (!chatId) return;

    const existingDoc = await conversation.external(() => getUserDoc(chatId));

    await ctx.reply(PROFILE_INTRO, { parse_mode: 'Markdown' });

    // Ждём текст или голос/аудио, повторяем при ошибке распознавания.
    let profile: UserProfile | null = null;
    while (!profile) {
      const next = await conversation.waitFor([
        'message:text',
        'message:voice',
        'message:audio',
      ]);
      const msg = next.message;

      if (msg.text?.trim() === '/cancel') {
        await ctx.reply('❌ Настройка профиля отменена. Вернуться к ней можно командой /profile.');
        throw new Error('CONVERSATION_CANCELLED');
      }

      try {
        if (msg.voice || msg.audio) {
          await ctx.reply('🎙 Распознаю голосовое сообщение, секунду…');
          const fileId = msg.voice ? msg.voice.file_id : msg.audio!.file_id;
          const format = msg.voice ? 'ogg' : detectAudioFormat(msg.audio!);
          profile = await conversation.external(async () => {
            const buffer = await downloadTelegramFile(next.api, fileId);
            return transcribeProfileAudio(buffer, format);
          });
        } else if (msg.text) {
          await ctx.reply('⏳ Обрабатываю ваш ответ…');
          const raw = msg.text.trim();
          profile = await conversation.external(() => summarizeProfile(raw));
        } else {
          await ctx.reply('Пришлите информацию о себе текстом или голосовым сообщением. /cancel — отмена.');
        }
      } catch (err) {
        console.error('Ошибка обработки ввода профиля:', err);
        await ctx.reply('❌ Не удалось обработать сообщение. Попробуйте отправить ещё раз или /cancel.');
      }
    }

    // Сохраняем профиль сразу, без подтверждения.
    await conversation.external(async () => {
      await saveUserProfile(chatId, {
        chatId,
        profile,
        session: { state: 'IDLE', pendingApartment: null },
        updatedAt: new Date().toISOString(),
      });
    });

    await ctx.reply(
      `✅ Профиль сохранён.\n\n⭐ Важные факты:\n${profile.importantFacts || '—'}\n\nℹ️ Доп. инфо:\n${profile.additionalInfo || '—'}\n\nОтредактировать профиль можно командой /profile.`
    );

    // Привязка Google Таблицы — отдельный шаг, только если её ещё нет.
    if (!existingDoc?.spreadsheetId) {
      const spreadsheetId = await askSpreadsheet(conversation, ctx);
      await conversation.external(() => saveUserProfile(chatId, { chatId, spreadsheetId }));
      await ctx.reply(
        '🎉 Готово! Таблица привязана. Теперь присылайте ссылки на объявления idealista, скриншоты или текст — я распознаю квартиру, составлю письмо и сохраню её в таблицу.'
      );
    }
  } catch (error: any) {
    if (error.message === 'CONVERSATION_CANCELLED') {
      return;
    }
    console.error('Ошибка в настройке профиля:', error);
    await ctx.reply('❌ Произошла ошибка при настройке профиля. Попробуйте начать заново командой /profile.');
  }
}
