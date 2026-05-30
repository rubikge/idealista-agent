# CLAUDE.md

Guidance for working in this repository. Read alongside `README.md` (user-facing overview) and `implementation-plan.md` (original design doc).

## What this is

Telegram-бот (`@st_1939_bot`) для поиска арендного жилья на idealista.com. Распознаёт объявления, генерирует письмо арендодателю на испанском, сохраняет квартиры в Google Таблицу пользователя. Развёрнут на Google Cloud Run в режиме webhook.

## Commands

```bash
npm run dev     # локальная разработка, long polling (tsx watch)
npm run build   # tsc -> dist/
npm test        # node --test (src/**/*.test.ts)
npm start       # запуск собранной версии
```

Тесты используют встроенный `node:test` + `tsx` loader. Тестов мало и они покрывают чистые функции (`utils.ts`, `scraper.ts`-парсер).

## Conventions

- **Язык**: TypeScript, строгий (`strict: true`), ESM с `module/moduleResolution: NodeNext`. Импорты локальных модулей **обязательно с расширением `.js`** (`'./config.js'`), даже для `.ts`-файлов — иначе NodeNext не разрешит путь.
- **Комментарии и пользовательские строки — на русском.** Логи, reply-сообщения, JSDoc написаны по-русски; следуй этому стилю.
- **Системные промпты LLM — на английском**, выходные строки от LLM — на целевом языке (сейчас испанский для письма, русский для саммари).
- **Чистые функции выноси в `utils.ts`** и покрывай тестами (`utils.test.ts`) — следуй TDD из глобальных правил пользователя. Бизнес-логику держи отделённой от grammY-хендлеров, чтобы её можно было юнит-тестировать без моков бота.
- Firestore не принимает `undefined` — перед записью объекты прогоняются через `JSON.parse(JSON.stringify(...))` (см. `saveUserProfile`).

## Architecture

Точка входа `src/index.ts` выбирает режим: **webhook** (Express, когда задан `K_SERVICE`/`USE_WEBHOOK`) или **long polling** (локально). Бот собирается в `bot/bot.ts`: плагин `conversations` с персистентным хранилищем в Firestore, регистрация диалога профиля, затем `registerHandlers`.

### Данные (Firestore, коллекция `users`, doc id = chatId)

`UserDoc` (`types.ts`): `profile: UserProfile`, `spreadsheetId`, `session: UserSession`. Сессия хранит `state` (`IDLE` | `AWAITING_NOTE`) и `pendingApartment` — квартиру, ждущую подтверждения добавления в таблицу. Состояние плагина `conversations` лежит в отдельной коллекции `conversations` (нужно для webhook + scale-to-zero, иначе многошаговый опрос теряется между запросами).

### Поток обработки объявления (`handlers.ts`)

1. Пользователь шлёт ссылку / фото / длинный текст.
2. `processListing` запускается **в фоне** через `runInBackground` (см. ниже), а вебхук отвечает сразу.
3. Если дана ссылка — страница скачивается через Firecrawl (`scraper.ts`).
4. `extractApartmentData` (`llm.ts`) — извлечение структурированных полей по JSON-schema.
5. `generateApplicationMessage` (`llm.ts`) — письмо на испанском.
6. Квартира сохраняется как `pendingApartment`, пользователю показывается карточка + inline-кнопки (`menu.ts`).
7. По кнопке «Добавить в таблицу» — `appendApartmentToSheet` (`sheets.ts`), строка из 11 колонок (`buildSheetRow` в `utils.ts`).

### LLM (`llm.ts`)

Единый low-level `chatCompletion` бьёт в OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, модель `google/gemini-3.5-flash`) нативным `fetch`. Поддерживает текст и vision (image_url с data-URL), JSON-schema через `response_format`. Извлечение данных — `temperature 0.1`; письмо — `0.7`.

## Critical gotchas (Cloud Run)

- **Фоновая обработка обязательна.** Telegram считает вебхук провалившимся, если ответ не пришёл за ~10с, и бесконечно ретраит апдейт → бот «зависает». Firecrawl-скрапинг занимает ~60с, поэтому тяжёлая работа уходит в `runInBackground` (fire-and-forget), а на вебхук отвечаем 200 мгновенно.
- **Фоновой задаче нужен CPU после ответа** → деплой строго с `--no-cpu-throttling --min-instances=1 --timeout=300`, иначе инстанс заморозят/убьют и фон не доедет.
- Firecrawl fetch-таймаут поднят до 120с (`AbortSignal.timeout`).
- Webhook ставится по «секретному» пути `/<bot.token>`; при установке используется `drop_pending_updates: true`, чтобы не переобрабатывать залипшую очередь ретраев.

## External services

- **OpenRouter** — LLM (ключ `OPENROUTER_API_KEY`). Перешли на него с прямого Gemini API из-за 429 на ключе Gemini. Старый `services/gemini.ts` удалён/не используется.
- **Firecrawl** — скрапинг idealista в обход Imperva (ключ `FIRECRAWL_API_KEY`).
- **Google** — Firestore + Sheets через один сервисный аккаунт. В Cloud Run авторизация через runtime SA; пользователь выдаёт этому SA права редактора на свою таблицу.

GCP-координаты развёрнутого сервиса (project, URL, SA, секреты) — в личной памяти Claude, не дублируются здесь.
