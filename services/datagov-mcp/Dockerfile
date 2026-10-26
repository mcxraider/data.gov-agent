FROM python:3.12-slim

WORKDIR /app
COPY pyproject.toml .
RUN pip install --no-cache-dir \
    "fastmcp>=2.0" "httpx>=0.27" "pandas>=2.2" "matplotlib>=3.9" "duckdb>=1.4,<2" "openpyxl>=3.1,<4" "ijson>=3.4,<4" "pyarrow>=17" "pytest>=8"

COPY datagov.py dataset_errors.py geojson_data.py xlsx_data.py server.py test_server.py ./

# compose runs this as uid 1000 with capabilities dropped; the user must exist
# so pandas/matplotlib can resolve a home and $TMPDIR.
RUN useradd -u 1000 -m app && chown -R 1000:1000 /app

# Matplotlib needs a writable config dir or it warns and rebuilds its font cache.
ENV MPLCONFIGDIR=/tmp/mpl \
    PARQUET_DIR=/data/cache/parquet \
    CHARTS_DIR=/data/charts

EXPOSE 8000
CMD ["python", "server.py"]
