# Private eval runner. Only run_hermes.py runs in here: it needs the compose network to reach
# hermes-api, which publishes no port. Code is mounted read-only at /evals; only runs/ is writable.
FROM python:3.12-slim
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt
ENV EVALS_ROOT=/evals PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /evals
