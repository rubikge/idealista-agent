#!/usr/bin/env bash
# Локальный запуск бота (long polling) с автоматическим управлением webhook.
#
# Что делает:
#   1. Сбрасывает webhook прод-сервиса (drop_pending_updates) — иначе Telegram
#      отдаёт апдейты вебхуку, а локальный long polling их не видит.
#   2. Запускает `npm run dev` (tsx watch).
#   3. При выходе (Ctrl+C) восстанавливает webhook на URL Cloud Run, чтобы
#      прод снова начал получать апдейты — не нужно помнить об этом вручную.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="$(cat .project-id 2>/dev/null || echo idealista-agent-093440)"
REGION="europe-west1"
SERVICE="idealista-bot"

if [[ ! -f .env ]]; then
  echo "❌ Нет .env в корне проекта."; exit 1
fi
TOKEN="$(grep -E '^TELEGRAM_BOT_TOKEN=' .env | head -1 | cut -d= -f2- | tr -d '\r\n' | sed -E 's/^["'\'']//; s/["'\'']$//')"
if [[ -z "${TOKEN}" ]]; then
  echo "❌ TELEGRAM_BOT_TOKEN не найден в .env."; exit 1
fi
API="https://api.telegram.org/bot${TOKEN}"

restore_webhook() {
  echo
  echo "↩️  Восстанавливаю webhook прод-сервиса…"
  local url
  url="$(gcloud run services describe "${SERVICE}" \
        --region="${REGION}" --project="${PROJECT}" \
        --format='value(status.url)' 2>/dev/null || true)"
  if [[ -n "${url}" ]]; then
    if curl -fsS "${API}/setWebhook" \
         --data-urlencode "url=${url}/${TOKEN}" \
         -d "drop_pending_updates=true" >/dev/null; then
      echo "✅ Webhook возвращён на ${url}/<token>"
    else
      echo "⚠️  Не удалось установить webhook. Запусти scripts/deploy.sh или setWebhook вручную."
    fi
  else
    echo "⚠️  Не удалось определить URL сервиса через gcloud. Верни webhook через scripts/deploy.sh."
  fi
}
trap restore_webhook EXIT
trap 'exit 130' INT TERM

echo "🧹 Сбрасываю webhook (drop_pending_updates) для локального long polling…"
curl -fsS "${API}/deleteWebhook?drop_pending_updates=true" >/dev/null && echo "✅ Webhook сброшен"

echo "🚀 Запуск long polling (Ctrl+C — остановка и возврат webhook)…"
npm run dev
