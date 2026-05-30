# Idealista Agent

Telegram-бот, который помогает искать арендное жильё на [idealista.com](https://idealista.com): распознаёт объявления (ссылка / скриншот / скопированный текст), генерирует персонализированное сопроводительное письмо арендодателю на испанском языке и сохраняет квартиры в Google Таблицу пользователя.

Бот: [@st_1939_bot](https://t.me/st_1939_bot)

## Возможности

- **Профиль арендатора** — интерактивный опрос (`/start`, `/profile`), результат хранится в Firestore.
- **Распознавание объявлений** — три способа ввода:
  - ссылка на idealista (страница скачивается через Firecrawl в обход защиты Imperva);
  - скриншот объявления (vision-модель);
  - скопированный текст объявления.
- **Извлечение данных** — цена, площадь, комнаты, этаж, адрес/район, краткое саммари (через OpenRouter, JSON-schema).
- **Генерация письма** — вежливое убедительное письмо на испанском под конкретную квартиру и профиль.
- **Сохранение в Google Sheets** — после подтверждения квартира добавляется строкой в таблицу пользователя (можно приложить комментарий).

## Стек

| Слой | Технология |
|------|-----------|
| Язык / рантайм | Node.js + TypeScript (ESM, `module: NodeNext`) |
| Бот | [grammY](https://grammy.dev) + `@grammyjs/conversations` |
| HTTP (webhook) | Express |
| База данных | Cloud Firestore (`firebase-admin`) |
| Таблицы | Google Sheets API v4 (`googleapis`) |
| LLM | OpenRouter (OpenAI-совместимый API), модель `google/gemini-3.5-flash` |
| Скрапинг | [Firecrawl](https://firecrawl.dev) |
| Хостинг | Google Cloud Run + Cloud Buildpacks (без Dockerfile) |

## Структура проекта

```
src/
  index.ts              # точка входа: webhook (Express) или long polling
  config.ts             # чтение переменных окружения
  types.ts              # доменные типы (UserProfile, ApartmentData, UserDoc, сессии)
  utils.ts              # чистые функции (парсинг ссылок, buildSheetRow) + тесты
  bot/
    bot.ts              # сборка экземпляра grammY (плагины, conversations, handlers)
    conversation.ts     # пошаговый опрос профиля
    handlers.ts         # команды, сообщения, callback-кнопки, конвейер обработки объявления
    menu.ts             # inline-клавиатуры и callback-константы
  services/
    firestore.ts        # доступ к Firestore (профили, сессии, хранилище conversations)
    sheets.ts           # запись в Google Таблицу
    scraper.ts          # Firecrawl-скрапинг страниц idealista
    llm.ts              # OpenRouter: извлечение данных + генерация письма
```

## Локальный запуск

1. Установить зависимости:
   ```bash
   npm install
   ```
2. Скопировать `.env.example` → `.env` и заполнить значения (см. ниже).
3. Запустить в режиме разработки (long polling):
   ```bash
   npm run dev
   ```

### Переменные окружения

См. `.env.example`. Ключевые:

- `TELEGRAM_BOT_TOKEN` — токен бота.
- `OPENROUTER_API_KEY` — ключ OpenRouter (LLM).
- `FIRECRAWL_API_KEY` — ключ Firecrawl (скрапинг). Без него работает только ввод скриншотом/текстом.
- `GOOGLE_APPLICATION_CREDENTIALS` (локально, путь к JSON) **или** `GOOGLE_CREDENTIALS_JSON` (строка с ключом, для Cloud Run/Secret Manager).
- `GOOGLE_SERVICE_ACCOUNT_EMAIL` — email сервисного аккаунта, который показывается пользователю для выдачи прав редактора на таблицу.
- `USE_WEBHOOK` / `WEBHOOK_URL` — в Cloud Run webhook включается автоматически (через `K_SERVICE`).

Локально без вебхука авторизация Google идёт через ADC или JSON-файл; в Cloud Run — через runtime service account.

## Скрипты

```bash
npm run build   # tsc -> dist/
npm start       # node dist/index.js
npm run dev     # tsx watch src/index.ts (long polling)
npm test        # node --test по src/**/*.test.ts
```

## Деплой (Google Cloud Run)

Координаты развёрнутого сервиса — в личной памяти Claude. Базовая команда редеплоя:

```bash
gcloud run deploy idealista-bot --source . \
  --region=europe-west1 \
  --service-account=<SA> \
  --no-cpu-throttling --min-instances=1 --timeout=300 \
  --project=idealista-agent-093440
```

Важные флаги (`--no-cpu-throttling`, `--min-instances=1`, `--timeout=300`) обязательны: скрапинг через Firecrawl занимает ~60с и вынесен в фон, поэтому инстансу нужен CPU после ответа на вебхук. Подробности — в `CLAUDE.md`.
