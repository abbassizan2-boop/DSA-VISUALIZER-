#!/usr/bin/env python3
"""SortScope: a Python server for the searching & sorting visualizer.

Run it and open http://127.0.0.1:8000 :

    python app.py                # default port 8000
    python app.py --port 9000 --open

Only the Python standard library is used.  The browser UI (static/) calls the
JSON API below; every algorithm runs here in Python and the browser replays the
recorded steps as an animation.

    GET  /api/algorithms     catalog: complexity, properties, pseudocode
    POST /api/run            record the steps of one algorithm on given data
    POST /api/compare        run all sorting algorithms on the same data
    POST /api/benchmark      sweep input sizes (sorting or searching)
    POST /api/cases          best / average / worst case sweep for one algorithm
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from algorithms import (CATALOG, ORDER, SORTS, is_sorted, run_counted,
                        run_recorded)
from algorithms import bench
from algorithms.inputs import CASE_LABELS, KINDS, generate

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"

MAX_RUN_N = 150          # elements animated in the visualizer
MAX_STEPS = 40000        # animation steps per run
MAX_COMPARE_N = 2000
MAX_BENCH_N = 3000
MAX_CASE_N = 2000
MAX_VALUE = 1_000_000


TIMING_LOCK = threading.Lock()


class ApiError(Exception):
    pass


# ----------------------------------------------------------------- validation
def clean_numbers(raw, max_n):
    if not isinstance(raw, list):
        raise ApiError("data must be a list of numbers")
    if len(raw) > max_n:
        raise ApiError(f"Use at most {max_n} numbers here (you gave {len(raw)}).")
    out = []
    for v in raw:
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ApiError(f"'{v}' is not a number.")
        if v != v or abs(v) > MAX_VALUE:
            raise ApiError(f"Numbers must be between -{MAX_VALUE:,} and {MAX_VALUE:,}.")
        out.append(int(v) if float(v).is_integer() else float(v))
    return out


def need_algo(body, kind=None):
    key = body.get("algo")
    if key not in CATALOG:
        raise ApiError("Unknown algorithm.")
    if kind and CATALOG[key]["kind"] != kind:
        raise ApiError(f"{CATALOG[key]['name']} is not a {kind} algorithm.")
    return key


def need_sizes(body, max_n, max_count=8):
    sizes = body.get("sizes")
    if (not isinstance(sizes, list) or not sizes or len(sizes) > max_count
            or not all(isinstance(s, int) and not isinstance(s, bool) and 1 <= s <= max_n
                       for s in sizes)):
        raise ApiError(f"sizes must be 1 to {max_count} whole numbers between 1 and {max_n}.")
    return sorted(set(sizes))


# ------------------------------------------------------------------ endpoints
def api_algorithms(_body=None):
    return {
        "order": ORDER,
        "algorithms": CATALOG,
        "input_kinds": KINDS,
        "case_labels": CASE_LABELS,
        "limits": {"run_n": MAX_RUN_N, "compare_n": MAX_COMPARE_N,
                   "bench_n": MAX_BENCH_N, "case_n": MAX_CASE_N},
    }


def api_run(body):
    key = need_algo(body)
    meta = CATALOG[key]
    data = clean_numbers(body.get("data"), MAX_RUN_N)
    if not data:
        raise ApiError("Enter at least one number.")

    target = None
    autosorted = False
    start = list(data)
    if meta["kind"] == "search":
        raw_target = body.get("target")
        if isinstance(raw_target, bool) or not isinstance(raw_target, (int, float)):
            raise ApiError("Enter a number to search for.")
        target = clean_numbers([raw_target], 1)[0]
        if meta["needs_sorted"] and not is_sorted(start):
            start.sort()
            autosorted = True

    rec, result = run_recorded(key, start, target, limit=MAX_STEPS)
    if rec.overflow:
        raise ApiError(f"This run needs more than {MAX_STEPS:,} animation steps. "
                       "Use fewer numbers or a faster algorithm.")

    stats, _ = run_counted(key, start, target, repeats=3 if len(start) <= 500 else 1)
    # The counted run and the recorded run must agree: same algorithm, same ops.
    assert stats["comparisons"] == rec.comparisons and stats["swaps"] == rec.swaps

    out = {
        "algo": key,
        "kind": meta["kind"],
        "input": data,
        "start": start,
        "autosorted": autosorted,
        "target": target,
        "steps": rec.steps,
        "stats": {**stats, "n": len(start), "steps": len(rec.steps)},
    }
    if meta["kind"] == "search":
        out["result"] = {"found": result >= 0, "index": result}
    else:
        out["result"] = {"sorted": result}
    return out


def api_compare(body):
    if "data" in body:
        data = clean_numbers(body.get("data"), MAX_COMPARE_N)
    else:                                  # or let Python generate the input
        kind, n = body.get("kind", "random"), body.get("n", 300)
        if kind not in KINDS or not isinstance(n, int) or not 1 <= n <= MAX_COMPARE_N:
            raise ApiError(f"n must be a whole number from 1 to {MAX_COMPARE_N}.")
        data = generate(kind, n)
    if not data:
        raise ApiError("Enter at least one number.")
    algos = body.get("algos") or SORTS
    if not all(a in SORTS for a in algos):
        raise ApiError("Unknown sorting algorithm.")
    return {"n": len(data), "results": bench.compare_on_input(data, algos)}


def api_benchmark(body):
    mode = body.get("mode", "sort")
    sizes = need_sizes(body, MAX_BENCH_N if mode == "sort" else 50000)
    if mode == "search":
        res = bench.sweep_searches(sizes)
        metrics = {"comparisons": "Comparisons per search (average)",
                   "worst": "Comparisons for a missing target",
                   "time_us": "Time per search (µs)"}
    elif mode == "sort":
        kind = body.get("kind", "random")
        if kind not in KINDS:
            raise ApiError("Unknown input type.")
        algos = body.get("algos") or SORTS
        if not all(a in SORTS for a in algos):
            raise ApiError("Unknown sorting algorithm.")
        res = bench.sweep_sorts(sizes, kind, algos)
        metrics = {"time_us": "Execution time (µs)", "comparisons": "Comparisons",
                   "swaps": "Swaps", "writes": "Array writes"}
    else:
        raise ApiError("mode must be 'sort' or 'search'.")
    return {"mode": mode, "sizes": sizes, "metrics": metrics, "results": res}


def api_cases(body):
    key = need_algo(body)
    sizes = need_sizes(body, MAX_CASE_N, max_count=8)
    return {"algo": key, "sizes": sizes, "cases": bench.sweep_cases(key, sizes),
            "labels": CASE_LABELS}


def api_generate(body):
    kind = body.get("kind", "random")
    n = body.get("n", 20)
    if kind not in KINDS or not isinstance(n, int) or not 1 <= n <= MAX_RUN_N:
        raise ApiError("Bad generator settings.")
    return {"data": generate(kind, n)}


ROUTES_POST = {
    "/api/run": api_run,
    "/api/compare": api_compare,
    "/api/benchmark": api_benchmark,
    "/api/cases": api_cases,
    "/api/generate": api_generate,
}


# --------------------------------------------------------------------- server
class Handler(BaseHTTPRequestHandler):
    server_version = "SortScope/1.0"

    def log_message(self, fmt, *args):      # quieter console
        if self.path.startswith("/api/"):
            super().log_message(fmt, *args)

    def _send(self, status, payload, ctype="application/json; charset=utf-8"):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/algorithms":
            return self._send(200, api_algorithms())
        if path == "/":
            path = "/index.html"
        target = (STATIC / path.lstrip("/")).resolve()
        if STATIC not in target.parents or not target.is_file():
            return self._send(404, {"error": "Not found"})
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        fn = ROUTES_POST.get(path)
        if not fn:
            return self._send(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > 2_000_000:
                raise ApiError("Request too large.")
            body = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(body, dict):
                raise ApiError("Body must be a JSON object.")
            # Timed work runs one request at a time: concurrent requests would
            # compete for the interpreter and inflate each other's wall-clock times.
            with TIMING_LOCK:
                result = fn(body)
            self._send(200, result)
        except ApiError as e:
            self._send(400, {"error": str(e)})
        except json.JSONDecodeError:
            self._send(400, {"error": "Body is not valid JSON."})
        except Exception as e:            # pragma: no cover - safety net
            self._send(500, {"error": f"Server error: {e}"})


def make_server(host="127.0.0.1", port=8000):
    return ThreadingHTTPServer((host, port), Handler)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--open", action="store_true", help="open the browser")
    args = ap.parse_args()
    srv = make_server(args.host, args.port)
    url = f"http://{args.host}:{args.port}"
    print(f"SortScope running at {url}  (Ctrl+C to stop)")
    if args.open:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
