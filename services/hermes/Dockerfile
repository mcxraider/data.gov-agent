FROM debian:bookworm-slim

RUN apt-get update \
    # python3 for preflight.sh's JSON parsing: the readiness and capability payloads must be
    # inspected, not grepped, and this base image ships no python. jq would do, but Hermes
    # already implies a python runtime.
    && apt-get install -y --no-install-recommends curl ca-certificates git bash python3-minimal \
    && rm -rf /var/lib/apt/lists/*

# install.sh clones whatever HERMES_REPO_URL points at, and follows the branch
# tip (not a release tag) for any repo that isn't NousResearch/hermes-agent.
ARG HERMES_REPO_URL=https://github.com/mcxraider/hermes-agent-TAP.git
# A branch name follows its tip, so two builds a week apart install different code. Pass a
# commit SHA (compose reads HERMES_REPO_REF from .env) for a reproducible image. The installer
# takes `--commit SHA` / `--branch NAME`; a bare env var would be ignored.
ARG HERMES_REPO_REF=main
# Docker re-checks this URL every build and only invalidates the install below when the branch tip
# moved, so a plain `docker compose build` picks up new Hermes commits without --no-cache.
ADD https://api.github.com/repos/mcxraider/hermes-agent-TAP/commits/main /tmp/hermes-head.json

# /opt/hermes-revision records the commit that actually landed, so a running container can be
# identified: reading it from the checkout rather than the build arg, since `main` would
# otherwise record the literal string "main".

RUN --mount=type=secret,id=network_ca \
    export CURL_CA_BUNDLE=/run/secrets/network_ca SSL_CERT_FILE=/run/secrets/network_ca \
      GIT_SSL_CAINFO=/run/secrets/network_ca REQUESTS_CA_BUNDLE=/run/secrets/network_ca \
      UV_NATIVE_TLS=true NODE_EXTRA_CA_CERTS=/run/secrets/network_ca \
      HERMES_REPO_URL="$HERMES_REPO_URL"; \
    case "$HERMES_REPO_REF" in \
      [0-9a-f]*) [ ${#HERMES_REPO_REF} -ge 7 ] && ref="--commit $HERMES_REPO_REF" || ref="--branch $HERMES_REPO_REF" ;; \
      *) ref="--branch $HERMES_REPO_REF" ;; \
    esac; \
    curl -fsSL https://hermes-agent.nousresearch.com/install.sh -o /tmp/install-hermes.sh \
    && bash /tmp/install-hermes.sh --non-interactive --skip-browser --skip-computer-use \
         --dir /opt/hermes $ref \
    && rm /tmp/install-hermes.sh \
    && git -C /opt/hermes rev-parse HEAD > /opt/hermes-revision \
    && cat /opt/hermes-revision

# The bootstrap package above omits json; readiness needs the full standard library.
RUN apt-get update && apt-get install -y --no-install-recommends python3 \
    && python3 -c 'import json, urllib.request' \
    && rm -rf /var/lib/apt/lists/*

ENV HERMES_HOME=/root/.hermes \
    PATH="/root/.local/bin:${PATH}"

WORKDIR /app
COPY config.yaml SOUL.md entrypoint.sh preflight.sh preflight_mcp.py ./
RUN chmod +x entrypoint.sh preflight.sh

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["hermes"]
