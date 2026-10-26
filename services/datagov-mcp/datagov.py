"""data.gov.sg v2 API client.

Two non-obvious things, both measured against production:
  - Bare HTTP clients get 403. A real User-Agent is mandatory.
  - The API's own links.next cursor is BROKEN: idCursor[value]=N is ignored
    and page 1 is re-served forever. We page with &offset=N instead.
"""

import json
import os
import time
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone

import httpx

BASE = "https://api-production.data.gov.sg/v2/public/api"
HEADERS = {"User-Agent": "wog-datagov-agent/0.1"}
PAGE = 10_000  # limit>=20000 returns HTTP 413

_client = httpx.Client(headers=HEADERS, timeout=120)


DOWNLOAD_BASE = "https://api-open.data.gov.sg/v1/public/api"


class InvalidUpstreamResponse(ValueError):
    """The API returned an empty or invalid JSON response."""


def _delay(response, attempt):
    value = response.headers.get("Retry-After", "") if response is not None else ""
    try:
        return max(0, float(value))
    except ValueError:
        try:
            return max(0, (parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds())
        except (ValueError, TypeError):
            return 2**attempt


def request(url, *, params=None, destination=None, deadline=None, authenticated=False):
    params = dict(params or {})
    if authenticated and (key := os.environ.get("DATAGOV_API_KEY")):
        params["apiKey"] = key
    for attempt in range(5):
        response = None
        try:
            if deadline is not None and time.monotonic() >= deadline:
                raise TimeoutError("Download readiness deadline exceeded")
            timeout = min(120, max(0.1, deadline - time.monotonic())) if deadline else 120
            with _client.stream("GET", url, params=params or None, timeout=timeout) as response:
                response.raise_for_status()
                if destination is not None:
                    with open(destination, "wb") as output:
                        for chunk in response.iter_bytes():
                            output.write(chunk)
                    return None
                response.read()
                try:
                    return response.json()
                except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                    raise InvalidUpstreamResponse("Upstream API returned empty or invalid JSON") from exc
        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
            if isinstance(exc, httpx.HTTPStatusError) and response.status_code != 429 and response.status_code < 500:
                raise
            if attempt == 4:
                raise
            delay = _delay(response, attempt)
            if deadline is not None:
                delay = min(delay, max(0, deadline - time.monotonic()))
            time.sleep(delay)


def get(path, **params):
    return request(f"{BASE}{path}", params=params, authenticated=True)


def download_dataset(dataset_id, destination):
    """Return False when bulk export is unavailable; signed URLs never receive keys."""
    deadline = time.monotonic() + 120
    try:
        try:
            initiated = request(f"{DOWNLOAD_BASE}/datasets/{dataset_id}/initiate-download",
                                deadline=deadline, authenticated=True)["data"]
            if initiated.get("url"):
                request(initiated["url"], destination=destination)
                return True
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 404:
                raise
        while time.monotonic() < deadline:
            payload = request(f"{DOWNLOAD_BASE}/datasets/{dataset_id}/poll-download",
                              deadline=deadline, authenticated=True)["data"]
            if payload.get("url"):
                request(payload["url"], destination=destination)
                return True
            time.sleep(min(2, max(0, deadline - time.monotonic())))
        return False
    except (httpx.HTTPError, TimeoutError):
        return False


def list_datasets(page=1):
    return get("/datasets", page=page)


def dataset_metadata(dataset_id):
    return get(f"/datasets/{dataset_id}/metadata")["data"]


def get_rows(dataset_id, limit=PAGE, offset=0):
    return get(f"/datasets/{dataset_id}/list-rows", limit=limit, offset=offset)["data"]["rows"]


def iter_rows(dataset_id):
    """Yield complete offset pages, reducing oversized requests without skipping rows."""
    offset, size = 0, PAGE
    while True:
        try:
            rows = get_rows(dataset_id, limit=size, offset=offset)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 413 or size == 1:
                raise
            size = max(1, size // 2)
            continue
        yield rows
        offset += len(rows)
        if len(rows) < size:
            return


def fetch_rows(dataset_id):
    """Compatibility helper; ingestion uses iter_rows to bound memory."""
    return [row for page in iter_rows(dataset_id) for row in page]
