# syntax=docker/dockerfile:1
# The dependency stage is pure JavaScript (no native modules) and the OCR assets are platform-independent,
# so it runs on the build machine's native architecture instead of being emulated for each target.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
ARG OCR_LANGS="eng spa fra deu ita por nld pol tur ind vie cat glg rus ukr chi_sim ara jpn kor hin ben tha fas urd"
WORKDIR /app
COPY package.json package-lock.json ./
# Full install (the OCR engine and language models are build-time assets), vendor them into public/vendor, then keep only runtime dependencies.
RUN npm ci --ignore-scripts
COPY scripts ./scripts
RUN for l in $OCR_LANGS; do [ -d node_modules/@tesseract.js-data/$l ] || npm i --no-save --ignore-scripts @tesseract.js-data/$l; done \
 && OCR_LANGS="$OCR_LANGS" node scripts/vendor-ocr.mjs \
 && npm prune --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-alpine
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="BoteSplit" \
      org.opencontainers.image.description="Self-hosted shared expenses and common fund (PWA, offline, 24 languages, MCP)" \
      org.opencontainers.image.source="https://github.com/jesusgarrigues/botesplit" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
# System patches + init; npm/corepack/yarn are removed from the final image (the app does not need them at runtime: less attack surface).
RUN apk upgrade --no-cache && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 APP_VERSION=${VERSION}
WORKDIR /app
# The code is read-only for the user that runs the app (owned by root).
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY shared ./shared
COPY public ./public
COPY --from=deps /app/public/vendor ./public/vendor
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
