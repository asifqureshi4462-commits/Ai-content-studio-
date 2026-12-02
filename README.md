# AI Creator Growth Studio — Nexora AI

Personal, mobile-first AI social media growth, video analysis, platform-specific SEO, and approval-gated publishing studio for **YouTube**, **Instagram**, and **Facebook** (`Asia/Kolkata` timezone).

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Recharts, PWA (`vite-plugin-pwa`)
- **Backend**: Node.js 22, Express, TypeScript (`server.ts`)
- **Database**: Normalized relational SQLite (`node:sqlite` WAL mode) with AES-256-GCM encrypted secrets
- **Video Pipeline**: `ffmpeg` + `ffprobe` metadata, audio track extraction, keyframe extraction, and thumbnail validation
- **AI Routing**: Server-side `@google/genai` (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.1-flash-lite`, `gemini-3.5-transcribe`, `gemini-embedding-2`, `deep-research-preview-04-2026`, `gemini-3.1-flash-lite-image`) with multi-provider automatic failover (Gemini, OpenRouter, OpenAI, Anthropic Claude)
- **Scheduler**: `node-cron` locked to `Asia/Kolkata` with overlap job locks and idempotency keys

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`, claim your owner account on first run, and configure optional social OAuth / backup AI keys via environment variables or the **AI Providers** settings page.

## Scripts

- `npm run dev` — Run full-stack Express + Vite server on port 3000
- `npm run build` — Build production frontend bundle
- `npm run start` — Start production server
- `npm run lint` — TypeScript typecheck
- `npm test` — Run automated backend & security test suite
