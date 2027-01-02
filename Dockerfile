# Multi-stage production Dockerfile for firsttake (linux/amd64 and linux/arm64).
# Uses Node 26 LTS + separate-process FFmpeg + Chromium (NO local AI models).
# NOTE: Container redistribution including GPL FFmpeg requires GPL source compliance;
# see docs/FFMPEG_AND_CODECS.md.

FROM node:26-bookworm-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@10.30.1
COPY package.json pnpm-lock.yaml .pnpmfile.cjs ./
RUN pnpm install --frozen-lockfile

FROM node:26-bookworm-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@10.30.1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM node:26-bookworm-slim AS runner
WORKDIR /app

# Separate-process FFmpeg and Chromium for shared HTML/CSS caption & graphic rendering.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    chromium \
    ca-certificates \
    curl \
    fonts-noto-core \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system firsttake && useradd --system --gid firsttake --home /app firsttake

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV CHROME_PATH=/usr/bin/chromium
ENV FIRSTTAKE_DATA_DIR=/data
ENV FIRSTTAKE_MAX_EXPORTS=1
ENV FIRSTTAKE_MAX_TRANSCRIBES=2
ENV FIRSTTAKE_REQUIRE_SETUP_CODE=1

COPY --from=builder --chown=firsttake:firsttake /app/package.json ./
COPY --from=builder --chown=firsttake:firsttake /app/node_modules ./node_modules
COPY --from=builder --chown=firsttake:firsttake /app/.next ./.next
COPY --from=builder --chown=firsttake:firsttake /app/public ./public
COPY --from=builder --chown=firsttake:firsttake /app/scripts ./scripts
COPY --from=builder --chown=firsttake:firsttake /app/next.config.ts ./next.config.ts

RUN mkdir -p /data /backups && chown -R firsttake:firsttake /data /backups

USER firsttake
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -sf http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]
