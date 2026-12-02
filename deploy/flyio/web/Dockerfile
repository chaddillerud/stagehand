FROM node:20-bookworm-slim AS frontend-build

WORKDIR /build

COPY frontend/ ./

ENV REACT_APP_BACKEND_URL=""
ENV CI=false

RUN yarn install --network-timeout 600000
ARG STAGEHAND_BUILD_SHA=unknown
ENV REACT_APP_BUILD_SHA=${STAGEHAND_BUILD_SHA}
RUN yarn build

FROM python:3.11-slim-bookworm

WORKDIR /app/backend

RUN apt-get update && apt-get install -y \
    gcc \
    ffmpeg \
    nginx \
    openssl \
    ca-certificates \
    supervisor \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt /tmp/requirements.txt

RUN pip install --no-cache-dir -r /tmp/requirements.txt

COPY backend/ /app/backend/
COPY frontend/src/buildInfo.json /app/backend/buildInfo.json
ARG STAGEHAND_BUILD_SHA=unknown
RUN printf '%s\n' "$STAGEHAND_BUILD_SHA" > /app/backend/build_sha.txt

RUN mkdir -p /app/backend/audio_files /run/nginx

COPY --from=frontend-build /build/build /var/www/stagehand

COPY deploy/flyio/web/nginx.conf /etc/nginx/sites-available/default
COPY deploy/flyio/web/supervisord.conf /etc/supervisor/conf.d/stagehand.conf
COPY deploy/flyio/web/start.sh /start.sh

RUN sed -i 's/\r$//' /start.sh && chmod +x /start.sh

EXPOSE 8080

CMD ["/start.sh"]
