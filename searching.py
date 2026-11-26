"""Searching algorithms.  Each returns the index of ``target`` or -1."""

from __future__ import annotations


def linear_search(t, target=None):
    for i in range(len(t.a)):
        if t.eq(i, target, line=1):
            t.found(i, line=2)
            return i
    t.not_found(line=3)
    return -1


def binary_search(t, target=None):
    """Iterative binary search on a sorted list (O(1) extra space)."""
    lo, hi = 0, len(t.a) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        t.window(lo, hi, mid, line=2)
        r = t.probe(mid, target, line=3)
        if r == 0:
            t.found(mid, line=3)
            return mid
        if r < 0:
            lo = mid + 1
        else:
            hi = mid - 1
    t.not_found(line=6)
    return -1
