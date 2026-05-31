import express from 'express';
import { webhookCallback } from 'grammy';
import { createBot } from './bot/bot.js';
import { config } from './config.js';

const COMMANDS = [
  { command: 'start', description: 'Начать работу с ботом' },
  { command: 'profile', description: 'Настроить профиль арендатора' },
  { command: 'help', description: 'Помощь по использованию' },
  { command: 'cancel', description: 'Отменить текущий опрос' },
];

async function main(): Promise<void> {
  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN не установлен — бот не может стартовать.');
  }

  const bot = createBot();

  if (config.useWebhook) {
    // Режим Cloud Run: Express-сервер принимает вебхуки от Telegram
    const app = express();
    app.use(express.json());

    // Health-check для Cloud Run
    app.get('/', (_req, res) => {
      res.status(200).send('Idealista bot is running.');
    });

    // Вебхук Telegram размещаем по «секретному» пути с токеном бота
    app.use(`/${bot.token}`, webhookCallback(bot, 'express'));

    await bot.init();
    await bot.api.setMyCommands(COMMANDS);

    // Если задан публичный URL — автоматически регистрируем вебхук в Telegram
    if (config.webhookUrl) {
      const hookUrl = `${config.webhookUrl.replace(/\/$/, '')}/${bot.token}`;
      // drop_pending_updates: сбрасываем накопившуюся очередь ретраев Telegram
      // (после прежних таймаутов вебхука), чтобы бот не переобрабатывал залипшие апдейты.
      await bot.api.setWebhook(hookUrl, { drop_pending_updates: true });
      console.log(`Вебхук установлен: ${hookUrl}`);
    }

    app.listen(config.port, () => {
      console.log(`HTTP-сервер слушает порт ${config.port} (режим webhook).`);
    });
  } else {
    // Локальный режим: long polling
    await bot.api.setMyCommands(COMMANDS);
    await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => {});
    console.log('Запуск бота в режиме long polling…');
    
    const stopRunner = () => {
      console.log('Останавливаем бота...');
      bot.stop().then(() => process.exit(0));
    };
    process.once('SIGINT', stopRunner);
    process.once('SIGTERM', stopRunner);

    await bot.start({
      onStart: (info) => console.log(`Бот @${info.username} запущен.`),
      drop_pending_updates: true,
    });
  }
}

main().catch((err) => {
  console.error('Фатальная ошибка при запуске:', err);
  process.exit(1);
});
