FROM node:24-bookworm-slim

ENV NODE_ENV=production
ENV YT_DLP_PATH=/opt/instagram/bin/yt-dlp
ENV INSTALOADER_PATH=/opt/instagram/bin/instaloader
WORKDIR /app

COPY package.json package-lock.json ./
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-dejavu-core python3-venv \
    && python3 -m venv /opt/instagram \
    && /opt/instagram/bin/pip install --no-cache-dir --no-compile instaloader==4.16.1 yt-dlp==2026.12.12 \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force \
    && rm -rf /var/lib/apt/lists/*

COPY . .
CMD ["npm", "start"]
