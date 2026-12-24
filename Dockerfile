FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

COPY package.json ./
COPY server ./server
COPY tgcloud ./tgcloud
COPY web ./web

RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "index.js"]
