FROM node:26-bookworm-slim

# Separate-process system dependencies (FFmpeg GPL build + Chromium for shared HTML overlay rendering).
# Note: Container redistribution containing GPL FFmpeg requires GPL corresponding-source compliance;
# see docs/FFMPEG_AND_CODECS.md.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    chromium \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

ENV CHROME_PATH=/usr/bin/chromium
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

WORKDIR /app

COPY package.json pnpm-lock.yaml .pnpmfile.cjs ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

RUN mkdir -p .firsttake-data models

EXPOSE 3000
CMD ["pnpm", "start"]
