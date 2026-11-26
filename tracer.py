"""Instrumentation shared by every algorithm.

The tracer *owns* the array being sorted/searched.  Algorithms never touch the
list directly for comparisons or mutations - they go through the tracer:

    if t.gt(j, j + 1):        # compares a[j] > a[j+1] and counts it
        t.swap(j, j + 1)      # swaps and counts it

Because the counted operation *is* the real operation, the statistics can never
drift from what the algorithm actually did, and a recorded run can be replayed
step by step to reproduce the final array exactly (the test-suite checks this).

Two flavours:

* ``Counter``  - only counts (used for timing / benchmarks, very light).
* ``Recorder`` - counts *and* records a list of step dictionaries that the
  browser animates.
"""

from __future__ import annotations


def fmt(v):
    """Compact number formatting for step messages."""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


class Counter:
    recording = False

    def __init__(self, data):
        self.a = data              # the working list (mutated in place)
        self.comparisons = 0
        self.swaps = 0
        self.writes = 0            # element assignments to the main array
        self.peak_aux = 0          # peak auxiliary elements (buffer / stack)

    # ---- comparisons -----------------------------------------------------
    def gt(self, i, j, line=0):
        """a[i] > a[j]"""
        self.comparisons += 1
        return self.a[i] > self.a[j]

    def lt(self, i, j, line=0):
        """a[i] < a[j]"""
        self.comparisons += 1
        return self.a[i] < self.a[j]

    def le_aux(self, pi, pj, vi, vj, line=0):
        """vi <= vj, where the values come from a temporary merge buffer."""
        self.comparisons += 1
        return vi <= vj

    def eq(self, i, target, line=0):
        """a[i] == target"""
        self.comparisons += 1
        return self.a[i] == target

    def probe(self, i, target, line=0):
        """Three-way compare of a[i] with target: -1, 0 or +1 (one comparison)."""
        self.comparisons += 1
        x = self.a[i]
        return (x > target) - (x < target)

    # ---- mutations -------------------------------------------------------
    def swap(self, i, j, line=0):
        a = self.a
        a[i], a[j] = a[j], a[i]
        self.swaps += 1
        self.writes += 2

    def write(self, i, value, line=0, src=None):
        self.a[i] = value
        self.writes += 1

    # ---- bookkeeping / visual hints (no-ops when not recording) ----------
    def load_aux(self, lo, values, line=0):
        if len(values) > self.peak_aux:
            self.peak_aux = len(values)

    def clear_aux(self, line=0):
        pass

    def track_aux(self, size):
        if size > self.peak_aux:
            self.peak_aux = size

    def pivot(self, i, line=0, label="pivot"):
        pass

    def window(self, lo, hi, mid=None, line=0, msg=None):
        pass

    def region(self, lo, hi, line=0, msg=None):
        pass

    def mark_sorted(self, indices, line=0):
        pass

    def found(self, i, line=0):
        pass

    def not_found(self, line=0):
        pass

    def note(self, text, line=0):
        pass


class Recorder(Counter):
    """Counter that also records animation steps."""

    recording = True

    def __init__(self, data, limit=60000, target=None):
        super().__init__(data)
        self.steps = []
        self.limit = limit
        self.target = target
        self.overflow = False

    def _add(self, op, line, msg, **kw):
        if len(self.steps) >= self.limit:
            self.overflow = True
            return
        step = {"op": op, "l": line, "m": msg}
        step.update(kw)
        self.steps.append(step)

    # ---- comparisons -----------------------------------------------------
    def _cmp(self, i, j, symbol, result, line):
        a = self.a
        yes = "yes" if result else "no"
        self._add("cmp", line,
                  f"Is a[{i}] = {fmt(a[i])} {symbol} a[{j}] = {fmt(a[j])}?  {yes}",
                  i=i, j=j, r=bool(result))

    def gt(self, i, j, line=0):
        r = super().gt(i, j, line)
        self._cmp(i, j, ">", r, line)
        return r

    def lt(self, i, j, line=0):
        r = super().lt(i, j, line)
        self._cmp(i, j, "<", r, line)
        return r

    def le_aux(self, pi, pj, vi, vj, line=0):
        r = super().le_aux(pi, pj, vi, vj, line)
        pick = "left" if r else "right"
        self._add("auxcmp", line,
                  f"Is {fmt(vi)} <= {fmt(vj)}?  {'yes' if r else 'no'} - take the {pick} value",
                  i=pi, j=pj, r=bool(r))
        return r

    def eq(self, i, target, line=0):
        r = super().eq(i, target, line)
        self._add("cmp", line,
                  f"Is a[{i}] = {fmt(self.a[i])} equal to the target {fmt(target)}?  {'yes' if r else 'no'}",
                  i=i, j=None, r=bool(r))
        return r

    def probe(self, i, target, line=0):
        r = super().probe(i, target, line)
        x = fmt(self.a[i])
        t = fmt(target)
        if r == 0:
            msg = f"a[{i}] = {x} equals the target {t}"
        elif r > 0:
            msg = f"a[{i}] = {x} is larger than the target {t}: discard the right half"
        else:
            msg = f"a[{i}] = {x} is smaller than the target {t}: discard the left half"
        self._add("cmp", line, msg, i=i, j=None, r=r)
        return r

    # ---- mutations -------------------------------------------------------
    def swap(self, i, j, line=0):
        a = self.a
        msg = f"Swap a[{i}] = {fmt(a[i])} with a[{j}] = {fmt(a[j])}"
        super().swap(i, j, line)
        self._add("swap", line, msg, i=i, j=j)

    def write(self, i, value, line=0, src=None):
        super().write(i, value, line, src)
        self._add("set", line, f"Write {fmt(value)} into a[{i}]", i=i, v=value, s=src)

    # ---- visual hints ----------------------------------------------------
    def load_aux(self, lo, values, line=0):
        super().load_aux(lo, values, line)
        hi = lo + len(values) - 1
        self._add("aux", line,
                  f"Copy a[{lo}..{hi}] into a temporary buffer to merge its two sorted halves",
                  lo=lo, vals=list(values))

    def clear_aux(self, line=0):
        self._add("auxclear", line, "Merge finished: discard the buffer")

    def pivot(self, i, line=0, label="pivot"):
        if i is None:
            self._add("pivot", line, "", i=None, label=label, quiet=True)
        elif label == "min":
            self._add("pivot", line, f"New minimum so far: a[{i}] = {fmt(self.a[i])}",
                      i=i, label=label)
        else:
            self._add("pivot", line, f"Pivot is a[{i}] = {fmt(self.a[i])}", i=i, label=label)

    def window(self, lo, hi, mid=None, line=0, msg=None):
        if msg is None:
            if mid is None:
                msg = f"Working on positions {lo}..{hi}"
            else:
                msg = f"Search window is {lo}..{hi}; middle position is {mid}"
        self._add("window", line, msg, lo=lo, hi=hi, mid=mid)

    def region(self, lo, hi, line=0, msg=None):
        """Soft highlight for a sorted-so-far prefix (not final positions)."""
        if msg is None:
            msg = f"a[{lo}..{hi}] is sorted so far"
        self._add("region", line, msg, lo=lo, hi=hi)

    def mark_sorted(self, indices, line=0):
        idx = list(indices)
        if not idx:
            return
        if len(idx) == 1:
            msg = f"a[{idx[0]}] = {fmt(self.a[idx[0]])} is now in its final position"
        else:
            msg = f"Positions {idx[0]}..{idx[-1]} are now in their final positions"
        self._add("sorted", line, msg, idx=idx)

    def found(self, i, line=0):
        self._add("found", line, f"Found {fmt(self.a[i])} at index {i}", i=i)

    def not_found(self, line=0):
        self._add("notfound", line, f"{fmt(self.target)} is not in the array")

    def note(self, text, line=0):
        self._add("note", line, text)
