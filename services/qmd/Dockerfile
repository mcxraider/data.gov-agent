FROM oven/bun:1.4.4 AS bun

FROM node:22-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends sqlite3 libsqlite3-dev curl ca-certificates python3 make g++ git \
    && rm -rf /var/lib/apt/lists/*

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /opt/qmd
COPY qmd-TAP/package.json qmd-TAP/bun.lock ./
RUN --mount=type=secret,id=network_ca \
    SSL_CERT_FILE=/run/secrets/network_ca NODE_EXTRA_CA_CERTS=/run/secrets/network_ca \
    bun install --frozen-lockfile --ignore-scripts
COPY qmd-TAP/src ./src
COPY qmd-TAP/scripts ./scripts
COPY qmd-TAP/bin ./bin
COPY qmd-TAP/tsconfig*.json ./
RUN --mount=type=secret,id=network_ca \
    export SSL_CERT_FILE=/run/secrets/network_ca NODE_EXTRA_CA_CERTS=/run/secrets/network_ca; \
    npm_config_nodedir=/usr/local npm rebuild && npm run build \
    && ln -s /opt/qmd/bin/qmd /usr/local/bin/qmd

WORKDIR /app
COPY govtech-TAP-submission/services/qmd/index.yml govtech-TAP-submission/services/qmd/entrypoint.sh ./
RUN chmod +x entrypoint.sh

ENV XDG_CONFIG_HOME=/config \
    XDG_CACHE_HOME=/data/cache

EXPOSE 8181
ENTRYPOINT ["/app/entrypoint.sh"]
