import { Bot, session } from 'grammy';
import { conversations, createConversation } from '@grammyjs/conversations';
import { MyContext } from '../types.js';
import { config } from '../config.js';
import { conversationStorage } from '../services/firestore.js';
import { setupProfileConversation } from './conversation.js';
import { registerHandlers } from './handlers.js';

/**
 * Creates and configures a Grammy bot instance with all plugins and handlers.
 * Does not start the bot — startup (long polling / webhook) is performed in index.ts.
 */
export function createBot(): Bot<MyContext> {
  const bot = new Bot<MyContext>(config.telegramBotToken);

  // The session plugin is required for conversations to work
  bot.use(
    session({
      initial: () => ({}),
      storage: conversationStorage,
    })
  );

  // Conversations plugin
  bot.use(conversations());

  // Register the profile setup conversation under the identifier 'setupProfile'
  bot.use(createConversation(setupProfileConversation, 'setupProfile'));

  // Commands, messages, and callbacks
  registerHandlers(bot);

  // Global error interceptor to prevent a single failure from crashing the bot
  bot.catch((err) => {
    console.error('Unhandled error in bot:', err.error);
  });

  return bot;
}
