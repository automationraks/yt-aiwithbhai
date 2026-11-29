FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    PYTHON_PATH=/opt/venv/bin/python \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    PORT=8787

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv build-essential \
 && python3 -m venv /opt/venv \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY requirements.txt ./
RUN /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
COPY src ./src
COPY assets ./assets

RUN mkdir -p /app/output /app/temp \
 && chown -R node:node /app /opt/venv
USER node

EXPOSE 8787
CMD ["npm", "start"]
