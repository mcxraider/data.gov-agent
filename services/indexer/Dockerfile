FROM python:3.12-slim

WORKDIR /app
RUN pip install --no-cache-dir "httpx>=0.27"
COPY build_corpus.py test_corpus.py ./

ENV CORPUS_DIR=/data/corpus
CMD ["python", "build_corpus.py"]
