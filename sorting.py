"""Sorting algorithms.

Every function takes a tracer ``t`` (see tracer.py) that owns the list and
counts / records each comparison and mutation.  The ``line=`` numbers refer to
the pseudocode in catalog.py so the UI can highlight the line being executed.
"""

from __future__ import annotations


def bubble_sort(t, target=None):
    n = len(t.a)
    for p in range(n - 1):
        swapped = False
        for j in range(n - p - 1):
            if t.gt(j, j + 1, line=3):
                t.swap(j, j + 1, line=4)
                swapped = True
        t.mark_sorted([n - p - 1], line=5)
        if not swapped:
            t.note("No swaps in this pass, so the array is already sorted: stop early", line=6)
            break
    t.mark_sorted(range(n), line=6)


def selection_sort(t, target=None):
    n = len(t.a)
    for i in range(n - 1):
        m = i
        t.pivot(m, line=1, label="min")
        for j in range(i + 1, n):
            if t.lt(j, m, line=3):
                m = j
                t.pivot(m, line=3, label="min")
        if m != i:
            t.swap(i, m, line=4)
        t.pivot(None, line=4)
        t.mark_sorted([i], line=5)
    if n:
        t.mark_sorted([n - 1], line=5)


def insertion_sort(t, target=None):
    n = len(t.a)
    for i in range(1, n):
        j = i
        while j > 0 and t.gt(j - 1, j, line=2):
            t.swap(j - 1, j, line=3)
            j -= 1
        t.region(0, i, line=5)
    t.mark_sorted(range(n), line=5)


def merge_sort(t, target=None):
    a = t.a
    n = len(a)

    def rec(lo, hi):
        if lo >= hi:
            return
        mid = (lo + hi) // 2
        rec(lo, mid)
        rec(mid + 1, hi)

        t.window(lo, hi, line=4,
                 msg=f"Merge the sorted halves a[{lo}..{mid}] and a[{mid + 1}..{hi}]")
        buf = a[lo:hi + 1]
        t.load_aux(lo, buf, line=4)
        left_end = mid - lo + 1
        i, j, k = 0, left_end, lo
        while i < left_end and j < len(buf):
            if t.le_aux(lo + i, lo + j, buf[i], buf[j], line=5):
                t.write(k, buf[i], line=5, src=lo + i)
                i += 1
            else:
                t.write(k, buf[j], line=5, src=lo + j)
                j += 1
            k += 1
        while i < left_end:
            t.write(k, buf[i], line=6, src=lo + i)
            i += 1
            k += 1
        while j < len(buf):
            t.write(k, buf[j], line=6, src=lo + j)
            j += 1
            k += 1
        t.clear_aux(line=6)

    rec(0, n - 1)
    t.mark_sorted(range(n), line=6)


def quick_sort(t, target=None):
    """Lomuto partition, last element as pivot.

    The smaller side is processed recursively and the larger side iteratively,
    which keeps the call stack at O(log n) even on already-sorted input (the
    classic O(n^2) time case still shows up in comparisons, as intended).
    """
    n = len(t.a)

    def rec(lo, hi, depth):
        while lo < hi:
            t.track_aux(depth + 1)
            t.window(lo, hi, line=2)
            t.pivot(hi, line=2)
            i = lo
            for j in range(lo, hi):
                if t.lt(j, hi, line=3):
                    if i != j:
                        t.swap(i, j, line=3)
                    i += 1
            if i != hi:
                t.swap(i, hi, line=4)
            t.pivot(None, line=4)
            t.mark_sorted([i], line=4)
            if i - lo < hi - i:
                rec(lo, i - 1, depth + 1)
                lo = i + 1
            else:
                rec(i + 1, hi, depth + 1)
                hi = i - 1
        if lo == hi:
            t.mark_sorted([lo], line=1)

    rec(0, n - 1, 0)
    t.mark_sorted(range(n), line=1)


def heap_sort(t, target=None):
    n = len(t.a)

    def sift(size, i):
        while True:
            left, right, big = 2 * i + 1, 2 * i + 2, i
            if left < size and t.gt(left, big, line=5):
                big = left
            if right < size and t.gt(right, big, line=5):
                big = right
            if big == i:
                return
            t.swap(i, big, line=5)
            i = big

    t.note("Build a max-heap: every parent is at least as large as its children", line=0)
    for i in range(n // 2 - 1, -1, -1):
        sift(n, i)
    for end in range(n - 1, 0, -1):
        t.swap(0, end, line=2)
        t.mark_sorted([end], line=3)
        t.window(0, end - 1, line=4, msg=f"Heap is now a[0..{end - 1}]; sift the new root down")
        sift(end, 0)
    t.mark_sorted(range(n), line=3)
