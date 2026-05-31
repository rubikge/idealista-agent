#!/usr/bin/env bash
# Local startup of the bot (long polling) with automatic webhook management.
#
# What it does:
#   1. Resets the production webhook (drop_pending_updates) — otherwise Telegram
#      delivers updates to the webhook, and the local long polling doesn't see them.
#   2. Starts `npm run dev` (tsx watch).
#   3. Upon exit (Ctrl+C), restores the webhook to the Cloud Run URL so that
#      production starts receiving updates again — no need to remember this manually.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="$(cat .project-id 2>/dev/null || echo idealista-agent-093440)"
REGION="europe-west1"
SERVICE="idealista-bot"

if [[ ! -f .env ]]; then
  echo "❌ No .env file found in the project root."; exit 1
fi
TOKEN="$(grep -E '^TELEGRAM_BOT_TOKEN=' .env | head -1 | cut -d= -f2- | tr -d '\r\n' | sed -E 's/^["'\'']//; s/["'\'']$//')"
if [[ -z "${TOKEN}" ]]; then
  echo "❌ TELEGRAM_BOT_TOKEN not found in .env."; exit 1
fi
API="https://api.telegram.org/bot${TOKEN}"

restore_webhook() {
  echo
  echo "↩️  Restoring production webhook..."
  local url
  url="$(gcloud run services describe "${SERVICE}" \
        --region="${REGION}" --project="${PROJECT}" \
        --format='value(status.url)' 2>/dev/null || true)"
  if [[ -n "${url}" ]]; then
    if curl -fsS "${API}/setWebhook" \
         --data-urlencode "url=${url}/${TOKEN}" \
         -d "drop_pending_updates=true" >/dev/null; then
      echo "✅ Webhook restored to ${url}/<token>"
    else
      echo "⚠️  Failed to set webhook. Run scripts/deploy.sh or setWebhook manually."
    fi
  else
    echo "⚠️  Failed to determine service URL via gcloud. Restore webhook via scripts/deploy.sh."
  fi
}
trap restore_webhook EXIT
trap 'exit 130' INT TERM

echo "🧹 Deleting webhook (drop_pending_updates) for local long polling..."
curl -fsS "${API}/deleteWebhook?drop_pending_updates=true" >/dev/null && echo "✅ Webhook deleted"

echo "🚀 Starting long polling (Ctrl+C — stop and restore webhook)..."
npm run dev
