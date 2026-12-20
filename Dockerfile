# syntax=docker/dockerfile:1
FROM node:25-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:25-alpine
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="Escote" \
      org.opencontainers.image.description="Gastos compartidos y fondo común, autohospedable (PWA, offline, MCP)" \
      org.opencontainers.image.source="https://github.com/jesusgarrigues/escote" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
# Parches del sistema + init; se elimina npm/corepack/yarn de la imagen final (la app no los necesita en ejecución: menos superficie de ataque).
RUN apk upgrade --no-cache && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 APP_VERSION=${VERSION}
WORKDIR /app
# El código es de solo lectura para el usuario que ejecuta la app (propiedad de root).
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY shared ./shared
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
