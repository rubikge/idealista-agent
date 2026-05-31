#!/usr/bin/env bash
# Деплой бота на Cloud Run (webhook-режим) + установка webhook.
#
# Что делает:
#   1. Локальная сборка и тесты как гейт (деплой не пойдёт, если что-то падает).
#   2. `gcloud run deploy` с обязательными флагами (см. CLAUDE.md / память):
#      --no-cpu-throttling --min-instances=1 --timeout=300.
#      Секреты уже привязаны к сервису — повторно --set-secrets не нужно.
#   3. Узнаёт актуальный URL сервиса и ставит на него webhook Telegram
#      (drop_pending_updates), чтобы прод сразу начал принимать апдейты —
#      в т.ч. если перед этим бот гонялся локально (long polling).
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="$(cat .project-id 2>/dev/null || echo idealista-agent-093440)"
SA="$(cat .sa-email 2>/dev/null || echo idealista-bot@idealista-agent-093440.iam.gserviceaccount.com)"
REGION="europe-west1"
SERVICE="idealista-bot"

echo "🧪 Сборка…"
npm run build
echo "🧪 Тесты…"
npm test

echo "🚢 Деплой ${SERVICE} → ${PROJECT}/${REGION} (SA: ${SA})…"
gcloud run deploy "${SERVICE}" \
  --source . \
  --region="${REGION}" \
  --project="${PROJECT}" \
  --service-account="${SA}" \
  --no-cpu-throttling \
  --min-instances=1 \
  --timeout=300

URL="$(gcloud run services describe "${SERVICE}" \
      --region="${REGION}" --project="${PROJECT}" \
      --format='value(status.url)')"
echo "🌐 Service URL: ${URL}"

if [[ -f .env ]]; then
  TOKEN="$(grep -E '^TELEGRAM_BOT_TOKEN=' .env | head -1 | cut -d= -f2- | tr -d '\r\n' | sed -E 's/^["'\'']//; s/["'\'']$//')"
fi
if [[ -n "${TOKEN:-}" && -n "${URL}" ]]; then
  echo "🔗 Ставлю webhook…"
  if curl -fsS "https://api.telegram.org/bot${TOKEN}/setWebhook" \
       --data-urlencode "url=${URL}/${TOKEN}" \
       -d "drop_pending_updates=true" >/dev/null; then
    echo "✅ Webhook установлен на ${URL}/<token>"
  else
    echo "⚠️  Деплой прошёл, но webhook не установился. Проверь токен / setWebhook вручную."
  fi
else
  echo "⚠️  Нет TELEGRAM_BOT_TOKEN в .env или URL сервиса — webhook не установлен."
fi

echo "✅ Готово."
