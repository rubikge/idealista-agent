import express from 'express';
import { webhookCallback } from 'grammy';
import { createBot } from './bot/bot.js';
import { config } from './config.js';

const COMMANDS = [
  { command: 'start', description: 'Start working with the bot' },
  { command: 'profile', description: 'Configure tenant profile' },
  { command: 'help', description: 'Help and usage instructions' },
  { command: 'cancel', description: 'Cancel current setup flow' },
];

async function main(): Promise<void> {
  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is not set — the bot cannot start.');
  }

  const bot = createBot();

  if (config.useWebhook) {
    // Cloud Run mode: Express server receives webhooks from Telegram
    const app = express();
    app.use(express.json());

    // Health-check for Cloud Run
    app.get('/', (_req, res) => {
      res.status(200).send('Idealista bot is running.');
    });

    // Place the Telegram webhook at a "secret" path with the bot token
    app.use(`/${bot.token}`, webhookCallback(bot, 'express'));

    await bot.init();
    await bot.api.setMyCommands(COMMANDS);

    // If a public URL is specified, automatically register the webhook in Telegram
    if (config.webhookUrl) {
      const hookUrl = `${config.webhookUrl.replace(/\/$/, '')}/${bot.token}`;
      // drop_pending_updates: clear the accumulated Telegram retry queue
      // (after previous webhook timeouts) to prevent the bot from reprocessing stuck updates.
      await bot.api.setWebhook(hookUrl, { drop_pending_updates: true });
      console.log(`Webhook set: ${hookUrl}`);
    }

    app.listen(config.port, () => {
      console.log(`HTTP server listening on port ${config.port} (webhook mode).`);
    });
  } else {
    // Local mode: long polling
    await bot.api.setMyCommands(COMMANDS);
    await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => {});
    console.log('Starting bot in long polling mode...');
    
    const stopRunner = () => {
      console.log('Stopping bot...');
      bot.stop().then(() => process.exit(0));
    };
    process.once('SIGINT', stopRunner);
    process.once('SIGTERM', stopRunner);

    await bot.start({
      onStart: (info) => console.log(`Bot @${info.username} is running.`),
      drop_pending_updates: true,
    });
  }
}

main().catch((err) => {
  console.error('Fatal error on startup:', err);
  process.exit(1);
});
