"""Benchmarks: same-input comparison, size sweeps and best/avg/worst case sweeps."""

from __future__ import annotations

import random
from time import perf_counter

from . import CATALOG, SEARCHES, SORTS, run_counted
from .inputs import CASE_LABELS, case_input, generate


def _repeats(n: int) -> int:
    return 3 if n <= 500 else 1


def compare_on_input(data, algos=None):
    """Run every sorting algorithm on the same data."""
    out = {}
    for key in algos or SORTS:
        stats, _ = run_counted(key, data, repeats=_repeats(len(data)))
        out[key] = stats
    return out


def sweep_sorts(sizes, kind="random", algos=None, seed=7):
    """Sorting stats for each algorithm at each size (same data for all)."""
    algos = algos or SORTS
    results = {k: [] for k in algos}
    for n in sizes:
        data = generate(kind, n, seed=seed)
        for key in algos:
            stats, _ = run_counted(key, data, repeats=_repeats(n))
            results[key].append(stats)
    return results


def sweep_searches(sizes, seed=7, queries=25):
    """Searching stats on sorted data.

    ``comparisons`` is the mean over random present targets, ``worst`` is an
    absent target, and ``time_us`` is the mean time per search.
    """
    results = {k: [] for k in SEARCHES}
    for n in sizes:
        rng = random.Random(seed)
        data = sorted(rng.sample(range(1, n * 4 + 1), n))
        targets = rng.sample(data, min(queries, n))
        for key in SEARCHES:
            cmps, total_us = 0, 0.0
            for tg in targets:
                s, _ = run_counted(key, data, tg)
                cmps += s["comparisons"]
                total_us += s["time_us"]
            worst, _ = run_counted(key, data, data[-1] + 1)
            results[key].append({
                "comparisons": round(cmps / len(targets), 2),
                "worst": worst["comparisons"],
                "time_us": round(total_us / len(targets), 2),
            })
    return results


def sweep_cases(key, sizes, seed=1):
    """Best / average / worst case stats for one algorithm across sizes."""
    cases = {c: [] for c in CASE_LABELS}
    is_search = CATALOG[key]["kind"] == "search"
    for n in sizes:
        for case in CASE_LABELS:
            data, targets = case_input(key, case, n, seed=seed)
            if is_search:
                tot = {"comparisons": 0, "swaps": 0, "writes": 0, "time_us": 0.0}
                for tg in targets:
                    s, _ = run_counted(key, data, tg)
                    for f in tot:
                        tot[f] += s[f]
                k = len(targets)
                cases[case].append({
                    "n": n,
                    "comparisons": round(tot["comparisons"] / k, 2),
                    "swaps": 0, "writes": 0,
                    "time_us": round(tot["time_us"] / k, 2),
                })
            else:
                s, _ = run_counted(key, data, repeats=_repeats(n))
                cases[case].append({"n": n, "comparisons": s["comparisons"],
                                    "swaps": s["swaps"], "writes": s["writes"],
                                    "time_us": s["time_us"]})
    return cases
