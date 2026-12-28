FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-dejavu-core python3-venv \
    && python3 -m venv /opt/instagram \
    && /opt/instagram/bin/pip install --no-cache-dir instaloader==4.16.1 \
    && rm -rf /var/lib/apt/lists/*

RUN /opt/instagram/bin/pip install --no-cache-dir yt-dlp==2026.12.12
ENV YT_DLP_PATH=/opt/instagram/bin/yt-dlp
ENV INSTALOADER_PATH=/opt/instagram/bin/instaloader

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .
CMD ["npm", "start"]
