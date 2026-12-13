import re
import time
import threading
from collections import defaultdict
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"

HISTOGRAM_BUCKETS = (
    0.005,
    0.01,
    0.025,
    0.05,
    0.1,
    0.25,
    0.5,
    1.0,
    2.5,
    5.0,
    10.0,
    30.0,
)

_UUID_RE = re.compile(
    r"/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=/|$)"
)
_INT_ID_RE = re.compile(r"/\d+(?=/|$)")


def _normalize_path(request: Request) -> str:
    route = request.scope.get("route")
    if route is not None and hasattr(route, "path"):
        return route.path
    path = request.url.path or "/"
    path = _UUID_RE.sub("/{id}", path)
    path = _INT_ID_RE.sub("/{id}", path)
    return path


def _escape_label(val: str) -> str:
    return str(val).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


class PrometheusMetricsCollector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.start_time = time.time()
        # (method, handler, status_str, status_class) -> count
        self.requests_total: dict[tuple[str, str, str, str], int] = defaultdict(int)
        # status_str -> count
        self.status_codes_total: dict[str, int] = defaultdict(int)
        # (method, handler) -> list of bucket counts (len = len(HISTOGRAM_BUCKETS) + 1 for +Inf)
        self.duration_buckets: dict[tuple[str, str], list[int]] = defaultdict(
            lambda: [0] * (len(HISTOGRAM_BUCKETS) + 1)
        )
        # (method, handler) -> sum of durations
        self.duration_sum: dict[tuple[str, str], float] = defaultdict(float)
        # (method, handler) -> count of observations
        self.duration_count: dict[tuple[str, str], int] = defaultdict(int)
        # (method, handler, status_str) -> unix timestamp of last request
        self.last_request_timestamp: dict[tuple[str, str, str], float] = {}
        # Global last request timestamp
        self.last_request_timestamp_global: float = self.start_time
        # method -> in-progress count
        self.in_progress: dict[str, int] = defaultdict(int)

    def inc_in_progress(self, method: str) -> None:
        with self._lock:
            self.in_progress[method] += 1

    def dec_in_progress(self, method: str) -> None:
        with self._lock:
            self.in_progress[method] = max(0, self.in_progress[method] - 1)

    def observe_request(
        self,
        method: str,
        handler: str,
        status_code: int,
        duration_seconds: float,
        timestamp: float,
    ) -> None:
        status_str = str(status_code)
        status_class = f"{status_code // 100}xx"
        with self._lock:
            self.requests_total[(method, handler, status_str, status_class)] += 1
            self.status_codes_total[status_str] += 1

            key = (method, handler)
            buckets = self.duration_buckets[key]
            for i, bound in enumerate(HISTOGRAM_BUCKETS):
                if duration_seconds <= bound:
                    buckets[i] += 1
            buckets[-1] += 1  # +Inf bucket
            self.duration_sum[key] += duration_seconds
            self.duration_count[key] += 1

            self.last_request_timestamp[(method, handler, status_str)] = timestamp
            self.last_request_timestamp_global = timestamp

    def render_prometheus(self) -> str:
        now = time.time()
        with self._lock:
            req_total = dict(self.requests_total)
            status_total = dict(self.status_codes_total)
            dur_buckets = {k: list(v) for k, v in self.duration_buckets.items()}
            dur_sum = dict(self.duration_sum)
            dur_cnt = dict(self.duration_count)
            last_ts = dict(self.last_request_timestamp)
            last_ts_global = self.last_request_timestamp_global
            in_prog = dict(self.in_progress)

        lines: list[str] = []

        # 1. Process / App Uptime
        lines.append("# HELP process_start_time_seconds Start time of the API process since unix epoch in seconds.")
        lines.append("# TYPE process_start_time_seconds gauge")
        lines.append(f"process_start_time_seconds {self.start_time:.6f}")

        lines.append("# HELP app_uptime_seconds Total uptime of the KTH backend API in seconds.")
        lines.append("# TYPE app_uptime_seconds gauge")
        lines.append(f"app_uptime_seconds {max(0.0, now - self.start_time):.6f}")

        # 2. In-progress requests
        lines.append("# HELP http_requests_in_progress Number of HTTP requests currently being processed.")
        lines.append("# TYPE http_requests_in_progress gauge")
        for method in ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
            val = in_prog.get(method, 0)
            lines.append(f'http_requests_in_progress{{method="{_escape_label(method)}"}} {val}')

        # 3. API Request Counts by Method, Handler, and Status Code
        lines.append("# HELP http_requests_total Total number of HTTP API requests by method, handler, and status code.")
        lines.append("# TYPE http_requests_total counter")
        for (method, handler, status_str, status_class), count in sorted(req_total.items()):
            lines.append(
                f'http_requests_total{{method="{_escape_label(method)}",handler="{_escape_label(handler)}",status="{_escape_label(status_str)}",status_class="{_escape_label(status_class)}"}} {count}'
            )

        # 4. Aggregated HTTP Status Code Counts
        lines.append("# HELP http_requests_by_status_total Total number of HTTP API requests grouped by HTTP status code.")
        lines.append("# TYPE http_requests_by_status_total counter")
        for status_str, count in sorted(status_total.items()):
            status_class = f"{int(status_str) // 100}xx" if status_str.isdigit() else "unknown"
            lines.append(
                f'http_requests_by_status_total{{status="{_escape_label(status_str)}",status_class="{_escape_label(status_class)}"}} {count}'
            )

        # 5. Request Duration Histogram
        lines.append("# HELP http_request_duration_seconds HTTP API request latency in seconds.")
        lines.append("# TYPE http_request_duration_seconds histogram")
        for (method, handler), buckets in sorted(dur_buckets.items()):
            m_esc = _escape_label(method)
            h_esc = _escape_label(handler)
            for i, bound in enumerate(HISTOGRAM_BUCKETS):
                lines.append(
                    f'http_request_duration_seconds_bucket{{method="{m_esc}",handler="{h_esc}",le="{bound}"}} {buckets[i]}'
                )
            lines.append(
                f'http_request_duration_seconds_bucket{{method="{m_esc}",handler="{h_esc}",le="+Inf"}} {buckets[-1]}'
            )
            lines.append(
                f'http_request_duration_seconds_sum{{method="{m_esc}",handler="{h_esc}"}} {dur_sum[(method, handler)]:.6f}'
            )
            lines.append(
                f'http_request_duration_seconds_count{{method="{m_esc}",handler="{h_esc}"}} {dur_cnt[(method, handler)]}'
            )

        # 6. Last-Request Timestamps
        lines.append("# HELP http_last_request_timestamp_seconds Unix epoch timestamp in seconds of the most recent HTTP API request per endpoint.")
        lines.append("# TYPE http_last_request_timestamp_seconds gauge")
        for (method, handler, status_str), ts in sorted(last_ts.items()):
            lines.append(
                f'http_last_request_timestamp_seconds{{method="{_escape_label(method)}",handler="{_escape_label(handler)}",status="{_escape_label(status_str)}"}} {ts:.6f}'
            )

        lines.append("# HELP http_last_request_timestamp_seconds_global Unix epoch timestamp in seconds of the most recent HTTP API request across all endpoints.")
        lines.append("# TYPE http_last_request_timestamp_seconds_global gauge")
        lines.append(f"http_last_request_timestamp_seconds_global {last_ts_global:.6f}")

        return "\n".join(lines) + "\n"


metrics_collector = PrometheusMetricsCollector()


class PrometheusMetricsMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        method = request.method
        metrics_collector.inc_in_progress(method)
        start = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            return response
        finally:
            duration = max(0.0, time.perf_counter() - start)
            now = time.time()
            handler = _normalize_path(request)
            metrics_collector.dec_in_progress(method)
            # Record metrics for all requests except the metrics scrape itself if desired,
            # or include all routes so scrapes are also visible.
            metrics_collector.observe_request(
                method=method,
                handler=handler,
                status_code=status_code,
                duration_seconds=duration,
                timestamp=now,
            )


def get_prometheus_metrics_response() -> Response:
    return Response(
        content=metrics_collector.render_prometheus(),
        media_type=PROMETHEUS_CONTENT_TYPE,
    )
