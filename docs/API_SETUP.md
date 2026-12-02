# API Key & OAuth Credential Setup Guide

All API keys, OAuth client secrets, and tokens stay strictly on the backend server. Never expose secrets in frontend bundles or commit `.env` files.

## 1. AI Providers

| Provider | Environment Variable | Developer Portal | Notes |
| --- | --- | --- | --- |
| Google Gemini | `GEMINI_API_KEY` | Google AI Studio (`https://aistudio.google.com`) | Powers `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-flash-lite`, `gemini-3.5-transcribe`, `gemini-embedding-2`, and `deep-research-preview-04-2026`. |
| OpenRouter | `OPENROUTER_API_KEY` | OpenRouter Keys (`https://openrouter.ai/keys`) | Optional backup provider for automatic failover. |
| OpenAI | `OPENAI_API_KEY` | OpenAI Platform (`https://platform.openai.com`) | Optional backup provider for automatic failover. |
| Anthropic Claude | `ANTHROPIC_API_KEY` | Anthropic Console (`https://console.anthropic.com`) | Optional backup provider for automatic failover. |

Additional provider keys can also be stored encrypted (AES-256-GCM) inside the **AI Providers** page in the dashboard.

## 2. YouTube (Google OAuth 2.0)

- **Env Vars**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- **Portal**: Google Cloud Console -> APIs & Services -> Credentials -> Create OAuth 2.0 Client ID (Web Application).
- **Enable APIs**: YouTube Data API v3, YouTube Analytics API.
- **Authorized Redirect URI**: `<PUBLIC_BASE_URL>/api/v1/social-accounts/youtube/callback`
- **Required Scopes**:
  - `https://www.googleapis.com/auth/youtube.readonly`
  - `https://www.googleapis.com/auth/youtube.upload`
  - `https://www.googleapis.com/auth/yt-analytics.readonly`
- **App Verification**: Unverified Google OAuth apps restrict YouTube uploads to `private` until Google OAuth verification & quota audit are approved.

## 3. Instagram & Facebook (Meta Graph API)

- **Env Vars**: `META_APP_ID`, `META_APP_SECRET`
- **Portal**: Meta for Developers (`https://developers.facebook.com`) -> Create App (Business).
- **Valid OAuth Redirect URIs**:
  - `<PUBLIC_BASE_URL>/api/v1/social-accounts/instagram/callback`
  - `<PUBLIC_BASE_URL>/api/v1/social-accounts/facebook/callback`
- **Required Permissions**:
  - Instagram: `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `pages_show_list` (requires an Instagram Business/Creator account linked to a Facebook Page).
  - Facebook: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `read_insights`.
- **App Review**: Meta App Review is required before publishing or reading insights for accounts outside app testers/admins.

## 4. Telegram & Web Push Notifications

- **Telegram**: Create a bot via `@BotFather` (`TELEGRAM_BOT_TOKEN`), retrieve your chat ID (`TELEGRAM_CHAT_ID`), and enable Telegram in **Notifications**.
- **Web Push**: Generate a VAPID key pair (`npx web-push generate-vapid-keys`) and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.

## 5. Testing Procedure

1. Configure `GEMINI_API_KEY` and optional provider/OAuth keys.
2. Open **AI Providers** and click **Test Connection** on any configured provider.
3. Open **Settings -> Social Accounts** to verify the exact OAuth callback URL and initiate official OAuth sign-in.
4. Run `npm test` to execute the automated API, security, failover, scheduler, and approval-gate test suite.
