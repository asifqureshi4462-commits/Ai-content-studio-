FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN npm install --omit=dev || npm install --omit=dev

COPY . .
RUN npm run build

RUN mkdir -p /app/data /app/storage/videos /app/storage/thumbnails /app/storage/audio /app/storage/frames /app/storage/docs

ENV NODE_ENV=production
ENV PORT=3000
ENV TIMEZONE=Asia/Kolkata

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:3000/api/v1/health || exit 1

CMD ["npm", "run", "start"]
