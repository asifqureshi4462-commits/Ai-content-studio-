# Known Limitations & Deployment Prerequisites

1. **Social Account OAuth Credentials Required for Live Sync & Publishing**:
   - YouTube OAuth requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with YouTube Data API v3 + YouTube Analytics API enabled and redirect URI `/api/v1/social-accounts/youtube/callback` whitelisted.
   - Instagram Business / Facebook Pages require `META_APP_ID` and `META_APP_SECRET` with Meta App Review permissions (`instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`) and redirect URI `/api/v1/social-accounts/<platform>/callback`.
   - Instagram Graph API Reels container ingestion additionally requires `PUBLIC_BASE_URL` (HTTPS) so Meta servers can fetch the scoped ephemeral media handoff during the active `uploading` window.

2. **AI Provider Keys**:
   - Live Gemini requests (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-transcribe`, `gemini-3.1-flash-lite`, `gemini-3.1-flash-lite-image`, `gemini-embedding-2`, `deep-research-preview-04-2026`) require `GEMINI_API_KEY` or a key saved in the encrypted AI Providers vault, and certain preview/pro models require a billed Gemini API project.
   - Automatic failover works across OpenAI, Anthropic, and OpenRouter when at least one backup provider key is configured in the vault or server `.env`.

3. **Persistence & VPS Deployment**:
   - In the standalone Node.js runtime, data is stored in SQLite WAL (`data/studio.db`) and uploaded media is kept in private local directories (`storage/videos`, `storage/thumbnails`, `storage/audio`, `storage/frames`).
   - For multi-node Cloud VPS deployment with PostgreSQL/S3/Redis/Docker/Nginx, see `deploy/docker-compose.yml`, `deploy/Dockerfile`, `deploy/nginx.conf`, and `docs/VPS_DEPLOYMENT.md`.
   - `ENCRYPTION_KEY` and `SESSION_SECRET` must be set persistently in `.env` on a production VPS; without them, ephemeral process secrets rotate across restarts.

4. **Push & Telegram Notifications**:
   - Browser Web Push requires generating and configuring `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
   - Telegram alerts require `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
