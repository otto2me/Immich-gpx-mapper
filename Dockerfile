FROM node:26-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS build
ARG APP_VERSION=unknown
ENV APP_VERSION=${APP_VERSION}
WORKDIR /app

COPY package.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm install

COPY backend backend
COPY frontend frontend
RUN npm run build
RUN npm prune --omit=dev

FROM salvoxia/immich-folder-album-creator@sha256:0bcb08e37a5de9bf2a2d7c1b1b6898351cd4a244306983e1d8126777dc34e789 AS creator

FROM node:26-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS runtime
RUN apk add --no-cache chromium chromium-swiftshader nss freetype harfbuzz ca-certificates ttf-freefont \
    postgresql16-client \
    && ln -s "$(command -v chromium-browser || command -v chromium)" /usr/local/bin/komoot-chromium
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    CONFIG_FILE=/data/config.json \
    STATIC_DIR=/app/public \
    KOMOOT_CHROMIUM_PATH=/usr/local/bin/komoot-chromium
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/backend/package.json ./backend/package.json
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/frontend/build ./public
COPY --from=creator /usr/local/bin/python3.15 /usr/local/bin/python3.15
COPY --from=creator /usr/local/lib/libpython3.15.so.1.0 /usr/local/lib/libpython3.15.so.1.0
COPY --from=creator /usr/local/lib/python3.15 /usr/local/lib/python3.15
COPY --from=creator /script/immich_auto_album.py /opt/immich-folder-album-creator/immich_auto_album.py
ADD --checksum=sha256:61c0538b37310020c5d3d1a9fe4fcaf753015332b9b4aee47f9d76c68a30b95a https://raw.githubusercontent.com/Salvoxia/immich-folder-album-creator/1b606bbec55316f256ade04d2d759efcd1ec81b7/LICENSE.md /opt/immich-folder-album-creator/LICENSE.md
USER node
RUN --network=none echo '84386fd19302938c52cf335b379240ec0a8207ddc03006339d4870e6681239fc  /opt/immich-folder-album-creator/immich_auto_album.py' | sha256sum -c - \
    && python3.15 -I /opt/immich-folder-album-creator/immich_auto_album.py --help >/dev/null \
    && python3.15 -I -m pip check

EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "backend/dist/server.js"]
