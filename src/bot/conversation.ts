import { MyConversation, MyConversationContext, UserProfile } from '../types.js';
import { saveUserProfile } from '../services/firestore.js';
import { extractSpreadsheetId } from '../utils.js';
import { config } from '../config.js';

// Помощник для безопасного запроса текстового ответа с поддержкой команды /cancel
async function askQuestion(
  conversation: MyConversation,
  ctx: MyConversationContext,
  questionText: string
): Promise<string> {
  await ctx.reply(questionText, { parse_mode: 'Markdown' });
  
  while (true) {
    const { message } = await conversation.waitFor('message:text');
    const text = message.text?.trim() || '';

    if (text === '/cancel') {
      await ctx.reply('❌ Настройка профиля отменена. Вы можете вернуться к ней в любое время с помощью команды /profile.');
      throw new Error('CONVERSATION_CANCELLED');
    }

    if (text) {
      return text;
    }
    await ctx.reply('Пожалуйста, отправьте текстовый ответ. Для отмены отправьте /cancel.');
  }
}

/**
 * Интерактивный пошаговый опросник для заполнения профиля
 */
export async function setupProfileConversation(
  conversation: MyConversation,
  ctx: MyConversationContext
) {
  try {
    const chatId = ctx.chat?.id;
    if (!chatId) return;

    await ctx.reply('🏡 **Настройка профиля арендатора для ИИ**\n\nЯ задам вам несколько вопросов о вашей ситуации. На основе этих ответов Gemini будет составлять вежливые, убедительные письма арендодателям на испанском языке под каждую квартиру.\n\n*Вы можете отменить процесс в любой момент, отправив команду /cancel.*');

    const tenantsCount = await askQuestion(
      conversation,
      ctx,
      '👥 **Шаг 1 из 8**: Сколько человек будет проживать в квартире? (например: "1 человек" или "пара (2 человека)")'
    );

    const relationship = await askQuestion(
      conversation,
      ctx,
      '💍 **Шаг 2 из 8**: Кем вы друг другу приходитесь? (например: "семейная пара", "один жилец", "друзья/коллеги")'
    );

    const employment = await askQuestion(
      conversation,
      ctx,
      '💼 **Шаг 3 из 8**: Каков ваш рабочий статус и тип контракта? Это самый важный пункт в Испании! Укажите компанию, стаж или фразу вроде "бессрочный контракт (contrato indefinido) в крупной IT-компании"'
    );

    const income = await askQuestion(
      conversation,
      ctx,
      '💰 **Шаг 4 из 8**: Каков ваш суммарный ежемесячный подтверждаемый доход? (например: "5000€ на двоих" или "3000€ чистыми после налогов")'
    );

    const pets = await askQuestion(
      conversation,
      ctx,
      '🐶 **Шаг 5 из 8**: Есть ли у вас домашние животные? (например: "нет" или "одна маленькая воспитанная собака, тихая")'
    );

    const moveInDate = await askQuestion(
      conversation,
      ctx,
      '📅 **Шаг 6 из 8**: Желаемая дата заселения и планируемый срок аренды? (например: "с 1 июля, на длительный срок от 1 года")'
    );

    const additionalInfo = await askQuestion(
      conversation,
      ctx,
      '✍️ **Шаг 7 из 8**: Дополнительная информация о вас, которую стоит упомянуть арендодателю? (например: "не курим, чистоплотные, готовы предоставить испанскую банковскую историю / выписки")'
    );

    // Получение Google Sheets
    const serviceAccountEmail = config.googleSheetsEmail || 'bot-sheets-writer@your-project.iam.gserviceaccount.com';
    const spreadsheetPrompt = `📊 **Шаг 8 из 8: Интеграция с Google Sheets**\n\n1. Создайте Google Таблицу на вашем Google Диске.\n2. Предоставьте права **Редактора (Editor)** для следующего технического email-адреса:\n\n\`${serviceAccountEmail}\`\n\n3. Отправьте мне **ссылку** на вашу созданную Google Таблицу.`;
    
    let spreadsheetId = '';
    while (true) {
      const sheetUrl = await askQuestion(conversation, ctx, spreadsheetPrompt);
      
      // Извлекаем ID таблицы из присланной ссылки
      const id = extractSpreadsheetId(sheetUrl);
      if (id) {
        spreadsheetId = id;
        break;
      } else {
        await ctx.reply('❌ Не удалось распознать ссылку на Google Таблицу. Ссылка должна быть вида: `https://docs.google.com/spreadsheets/d/.../edit`\nПожалуйста, отправьте ссылку еще раз или отправьте /cancel.');
      }
    }

    // Сохраняем профиль
    const profile: UserProfile = {
      tenantsCount,
      relationship,
      employment,
      income,
      pets,
      moveInDate,
      additionalInfo
    };

    await conversation.external(async () => {
      await saveUserProfile(chatId, {
        chatId,
        spreadsheetId,
        profile,
        session: { state: 'IDLE', pendingApartment: null },
        updatedAt: new Date().toISOString()
      });
    });

    await ctx.reply('🎉 **Поздравляю! Ваш профиль успешно настроен!**\n\nТеперь вы можете отправлять мне ссылки на квартиры с idealista.com. Я буду распознавать их, составлять сопроводительное письмо и добавлять квартиры в вашу таблицу.\n\nПроверить ваш текущий профиль можно командой /profile.');

  } catch (error: any) {
    if (error.message === 'CONVERSATION_CANCELLED') {
      return;
    }
    console.error('Ошибка в пошаговой настройке профиля:', error);
    await ctx.reply('❌ Произошла ошибка при настройке профиля. Пожалуйста, попробуйте начать заново с помощью команды /profile.');
  }
}
