import dotenv from 'dotenv';
dotenv.config();

export const config = {
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  // API-ключ OpenRouter (https://openrouter.ai) для генерации через OpenAI-совместимый API.
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  // API-ключ Firecrawl (https://www.firecrawl.dev) для обхода защиты Imperva на Idealista.
  firecrawlApiKey: process.env.FIRECRAWL_API_KEY || '',
  port: parseInt(process.env.PORT || '8080', 10),
  googleSheetsEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  // Данные сервисного аккаунта для авторизации Google APIs
  googleCredentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  googleCredentialsJson: process.env.GOOGLE_CREDENTIALS_JSON || '', // Возможность передать JSON-строку
  // Режим работы: webhook (Cloud Run) или long polling (локально).
  // По умолчанию webhook включается автоматически в Cloud Run (переменная K_SERVICE).
  useWebhook:
    process.env.USE_WEBHOOK === 'true' ||
    (process.env.USE_WEBHOOK !== 'false' && !!process.env.K_SERVICE),
  // Публичный URL сервиса Cloud Run для автоматической установки вебхука (опционально).
  webhookUrl: process.env.WEBHOOK_URL || '',
};

// Валидация необходимых переменных
if (!config.telegramBotToken) {
  console.warn('ПРЕДУПРЕЖДЕНИЕ: TELEGRAM_BOT_TOKEN не установлен в переменных окружения.');
}
if (!config.openRouterApiKey) {
  console.warn('ПРЕДУПРЕЖДЕНИЕ: OPENROUTER_API_KEY не установлен в переменных окружения.');
}
if (!config.firecrawlApiKey) {
  console.warn('ПРЕДУПРЕЖДЕНИЕ: FIRECRAWL_API_KEY не установлен — скрапинг страниц Idealista будет недоступен.');
}
