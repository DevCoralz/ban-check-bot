# Node 24 is required: the chat store uses the built-in node:sqlite module.
FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

# yt-dlp is the downloader engine for Instagram, Facebook, X, xvideos and more.
# ffmpeg cuts a big video into parts that Telegram accepts.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/ytdlp \
    && /opt/ytdlp/bin/pip install --quiet --no-cache-dir yt-dlp
ENV YT_DLP_PATH=/opt/ytdlp/bin/yt-dlp
ENV FFMPEG_PATH=/usr/bin/ffmpeg

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY vendor ./vendor
COPY assets ./assets

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npx", "--no-install", "tsx", "src/bot.ts"]
