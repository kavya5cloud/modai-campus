"""Prometheus metrics. Scraped by the monitoring profile at /metrics (blocked at the proxy for outsiders).

Labels are low-cardinality on purpose: route templates, never raw paths, user ids or query text.
"""

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest

HTTP_REQUESTS = Counter("modai_http_requests_total", "HTTP requests", ["method", "route", "status"])
HTTP_LATENCY = Histogram(
    "modai_http_request_seconds", "HTTP request latency", ["method", "route"],
    buckets=(0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60),
)
INFERENCE = Counter("modai_inference_total", "Model calls", ["kind", "model", "ok"])
INFERENCE_LATENCY = Histogram(
    "modai_inference_seconds", "Model call latency (whole response)", ["kind", "model"],
    buckets=(0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 40, 80, 160),
)
FIRST_TOKEN = Histogram(
    "modai_inference_first_token_seconds", "Time to first streamed token", ["model"],
    buckets=(0.1, 0.25, 0.5, 1, 2, 4, 8, 16, 32),
)
QUEUE_DEPTH = Gauge("modai_queue_depth", "Jobs waiting in the background queue")
AUTH_EVENTS = Counter("modai_auth_events_total", "Sign-in attempts", ["method", "outcome"])


def render() -> tuple[bytes, str]:
    return generate_latest(), CONTENT_TYPE_LATEST
