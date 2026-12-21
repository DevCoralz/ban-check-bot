# Node 24 is required: the chat and mail stores use the built-in node:sqlite module.
FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY vendor ./vendor
COPY assets ./assets
COPY site ./site

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npx", "--no-install", "tsx", "src/bot.ts"]
