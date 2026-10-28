FROM oven/bun:1.4.4 AS bun

FROM node:22-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends sqlite3 libsqlite3-dev curl ca-certificates python3 make g++ git \
    && rm -rf /var/lib/apt/lists/*

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

ARG QMD_REPO_REF=main
# Docker re-checks this URL every build and only invalidates the fetch below when the branch tip
# moved, so a plain `docker compose build` picks up new qmd commits without --no-cache.
ADD https://api.github.com/repos/mcxraider/qmd-TAP/commits/main /tmp/qmd-head.json
WORKDIR /opt/qmd
RUN --mount=type=secret,id=network_ca \
    export GIT_SSL_CAINFO=/run/secrets/network_ca; \
    git init . \
    && git remote add origin https://github.com/mcxraider/qmd-TAP.git \
    && git fetch --depth 1 origin "$QMD_REPO_REF" \
    && git checkout --detach FETCH_HEAD \
    && git rev-parse HEAD > /opt/qmd-revision
RUN --mount=type=secret,id=network_ca \
    SSL_CERT_FILE=/run/secrets/network_ca NODE_EXTRA_CA_CERTS=/run/secrets/network_ca \
    bun install --frozen-lockfile --ignore-scripts
RUN --mount=type=secret,id=network_ca \
    export SSL_CERT_FILE=/run/secrets/network_ca NODE_EXTRA_CA_CERTS=/run/secrets/network_ca; \
    npm_config_nodedir=/usr/local npm rebuild && npm run build \
    && ln -s /opt/qmd/bin/qmd /usr/local/bin/qmd

WORKDIR /app
COPY index.yml entrypoint.sh ./
RUN chmod +x entrypoint.sh

ENV XDG_CONFIG_HOME=/config \
    XDG_CACHE_HOME=/data/cache

EXPOSE 8181
ENTRYPOINT ["/app/entrypoint.sh"]
