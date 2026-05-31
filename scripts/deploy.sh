#!/usr/bin/env bash
# Deploy bot to Cloud Run (webhook mode) + setup webhook.
#
# What it does:
#   1. Local build and tests as a gate (deployment won't proceed if anything fails).
#   2. `gcloud run deploy` with mandatory flags (see CLAUDE.md / memory):
#      --no-cpu-throttling --min-instances=1 --timeout=300.
#      Secrets are already bound to the service — no need to run --set-secrets again.
#   3. Determines the current service URL and sets the Telegram webhook
#      (drop_pending_updates) so production starts accepting updates immediately —
#      including if the bot was previously run locally (long polling).
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="$(cat .project-id 2>/dev/null || echo idealista-agent-093440)"
SA="$(cat .sa-email 2>/dev/null || echo idealista-bot@idealista-agent-093440.iam.gserviceaccount.com)"
REGION="europe-west1"
SERVICE="idealista-bot"

echo "🧪 Building..."
npm run build
echo "🧪 Testing..."
npm test

echo "🚢 Deploying ${SERVICE} → ${PROJECT}/${REGION} (SA: ${SA})..."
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
  echo "🔗 Setting webhook..."
  if curl -fsS "https://api.telegram.org/bot${TOKEN}/setWebhook" \
       --data-urlencode "url=${URL}/${TOKEN}" \
       -d "drop_pending_updates=true" >/dev/null; then
    echo "✅ Webhook set to ${URL}/<token>"
  else
    echo "⚠️  Deploy succeeded, but webhook was not set. Check token / setWebhook manually."
  fi
else
  echo "⚠️  No TELEGRAM_BOT_TOKEN in .env or service URL — webhook not set."
fi

echo "✅ Done."
