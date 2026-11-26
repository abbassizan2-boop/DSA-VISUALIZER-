"""Input generators: ordinary test arrays and best/average/worst-case inputs."""

from __future__ import annotations

import random

KINDS = {
    "random": "Random",
    "nearly": "Nearly sorted",
    "reversed": "Reversed",
    "few": "Few unique values",
    "sorted": "Already sorted",
}


def generate(kind: str, n: int, seed=None) -> list:
    rng = random.Random(seed)
    if n <= 0:
        return []
    if kind == "sorted":
        return sorted(rng.sample(range(5, 5 + max(n * 3, 100)), n))
    if kind == "reversed":
        return sorted(rng.sample(range(5, 5 + max(n * 3, 100)), n), reverse=True)
    if kind == "nearly":
        a = sorted(rng.sample(range(5, 5 + max(n * 3, 100)), n))
        for _ in range(max(1, n // 10)):
            i, j = rng.randrange(n), rng.randrange(n)
            a[i], a[j] = a[j], a[i]
        return a
    if kind == "few":
        return [rng.choice((10, 20, 30, 40, 50)) for _ in range(n)]
    return rng.sample(range(5, 5 + max(n * 3, 100)), n)


# ----------------------------------------------------------------- case inputs
def _worst_merge(vals):
    """Arrange sorted ``vals`` so every merge interleaves (max comparisons)."""
    if len(vals) <= 1:
        return list(vals)
    return _worst_merge(vals[::2]) + _worst_merge(vals[1::2])


def _balanced_quick(vals):
    """Sorted ``vals`` arranged so a last-element pivot is (roughly) the median."""
    if len(vals) <= 2:
        return list(reversed(vals)) if len(vals) == 2 else list(vals)
    mid = len(vals) // 2
    return _balanced_quick(vals[:mid]) + _balanced_quick(vals[mid + 1:]) + [vals[mid]]


CASE_LABELS = {"best": "Best case", "average": "Average case", "worst": "Worst case"}


def case_input(algo_key: str, case: str, n: int, seed=1):
    """Return ``(data, targets)`` for a best/average/worst case run.

    ``targets`` is None for sorting; for searching it is a list of targets whose
    results are averaged (the average case uses random present values).
    """
    rng = random.Random(seed)
    base = sorted(rng.sample(range(5, 5 + max(n * 4, 100)), n)) if n else []

    if algo_key in ("linear", "binary"):
        if not base:
            return [], [0]
        if case == "best":
            t = base[0] if algo_key == "linear" else base[(n - 1) // 2]
            return base, [t]
        if case == "worst":
            return base, [base[-1] + 1]          # absent: probes everything
        k = min(25, n)
        return base, rng.sample(base, k)         # average: random present values

    if algo_key == "merge":
        if case == "best":
            return base, None
        if case == "worst":
            return _worst_merge(base), None
    elif algo_key == "quick":
        if case == "best":
            return _balanced_quick(base), None
        if case == "worst":
            return base, None                    # sorted + last pivot
    else:
        if case == "best":
            return base, None
        if case == "worst":
            return list(reversed(base)), None
    shuffled = base[:]
    rng.shuffle(shuffled)
    return shuffled, None
