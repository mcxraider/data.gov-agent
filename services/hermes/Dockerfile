FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates git bash \
    && rm -rf /var/lib/apt/lists/*

# install.sh clones whatever HERMES_REPO_URL points at, and follows the branch
# tip (not a release tag) for any repo that isn't NousResearch/hermes-agent.
ARG HERMES_REPO_URL=https://github.com/mcxraider/hermes-agent-TAP.git

RUN --mount=type=secret,id=network_ca \
    export CURL_CA_BUNDLE=/run/secrets/network_ca SSL_CERT_FILE=/run/secrets/network_ca \
      GIT_SSL_CAINFO=/run/secrets/network_ca REQUESTS_CA_BUNDLE=/run/secrets/network_ca \
      UV_NATIVE_TLS=true NODE_EXTRA_CA_CERTS=/run/secrets/network_ca \
      HERMES_REPO_URL="$HERMES_REPO_URL"; \
    curl -fsSL https://hermes-agent.nousresearch.com/install.sh -o /tmp/install-hermes.sh \
    && bash /tmp/install-hermes.sh --non-interactive --skip-browser --skip-computer-use --dir /opt/hermes \
    && rm /tmp/install-hermes.sh

ENV HERMES_HOME=/root/.hermes \
    PATH="/root/.local/bin:${PATH}"

WORKDIR /app
COPY config.yaml SOUL.md entrypoint.sh ./
RUN chmod +x entrypoint.sh

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["hermes"]
