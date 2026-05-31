import dotenv from 'dotenv';
dotenv.config();

export const config = {
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  // OpenRouter API key (https://openrouter.ai) for generation via OpenAI-compatible API.
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  // Firecrawl API key (https://www.firecrawl.dev) to bypass Imperva protection on Idealista.
  firecrawlApiKey: process.env.FIRECRAWL_API_KEY || '',
  port: parseInt(process.env.PORT || '8080', 10),
  googleSheetsEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  // Service account data for Google APIs authorization
  googleCredentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  googleCredentialsJson: process.env.GOOGLE_CREDENTIALS_JSON || '', // Capability to pass JSON string directly
  // Operation mode: webhook (Cloud Run) or long polling (locally).
  // By default, webhook is enabled automatically in Cloud Run (K_SERVICE variable).
  useWebhook:
    process.env.USE_WEBHOOK === 'true' ||
    (process.env.USE_WEBHOOK !== 'false' && !!process.env.K_SERVICE),
  // Public URL of the Cloud Run service to automatically set the webhook (optional).
  webhookUrl: process.env.WEBHOOK_URL || '',
};

// Validation of required variables
if (!config.telegramBotToken) {
  console.warn('WARNING: TELEGRAM_BOT_TOKEN is not set in environment variables.');
}
if (!config.openRouterApiKey) {
  console.warn('WARNING: OPENROUTER_API_KEY is not set in environment variables.');
}
if (!config.firecrawlApiKey) {
  console.warn('WARNING: FIRECRAWL_API_KEY is not set — scraping Idealista pages will be unavailable.');
}
