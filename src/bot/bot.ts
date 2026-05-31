import { Bot, session } from 'grammy';
import { conversations, createConversation } from '@grammyjs/conversations';
import { MyContext } from '../types.js';
import { config } from '../config.js';
import { conversationStorage } from '../services/firestore.js';
import { setupProfileConversation } from './conversation.js';
import { registerHandlers } from './handlers.js';

/**
 * Создаёт и настраивает экземпляр Grammy бота со всеми плагинами и обработчиками.
 * Не запускает бота — запуск (long polling / webhook) выполняется в index.ts.
 */
export function createBot(): Bot<MyContext> {
  const bot = new Bot<MyContext>(config.telegramBotToken);

  // Плагин session обязателен для работы conversations
  bot.use(
    session({
      initial: () => ({}),
      storage: conversationStorage,
    })
  );

  // Плагин conversations
  bot.use(conversations());

  // Регистрируем диалог настройки профиля под идентификатором 'setupProfile'
  bot.use(createConversation(setupProfileConversation, 'setupProfile'));

  // Команды, сообщения и колбэки
  registerHandlers(bot);

  // Глобальный перехват ошибок, чтобы один сбой не ронял бота
  bot.catch((err) => {
    console.error('Необработанная ошибка в боте:', err.error);
  });

  return bot;
}
