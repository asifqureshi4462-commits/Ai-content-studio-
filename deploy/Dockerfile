# Multi-stage Dockerfile for Node.js 22 (Render & Cloud VPS compatible)
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Install all dependencies (including Vite, plugins, TypeScript, esbuild) for compilation
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Verify TypeScript types and build production frontend + PWA bundle
RUN npm run lint && npm run build

FROM node:22-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV TIMEZONE=Asia/Kolkata

# Install only production runtime dependencies (includes tsx, express, @google/genai, etc.)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy built frontend and backend server source
COPY --from=builder /app/dist ./dist
COPY server.ts ./
COPY server ./server

RUN mkdir -p /app/data /app/storage/videos /app/storage/thumbnails /app/storage/audio /app/storage/frames /app/storage/docs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-3000}/api/v1/health" || exit 1'

CMD ["npm", "run", "start"]
