import json
import random
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import app as server  # noqa: E402
from algorithms import (CATALOG, SEARCHES, SORTS, run_counted,  # noqa: E402
                        run_recorded)
from algorithms.inputs import case_input, generate  # noqa: E402

SAMPLES = [
    [], [1], [2, 1], [1, 2, 3], [3, 2, 1], [5, 5, 5, 5], [3, 1, 2, 3, 1, 2],
    [-4, 10, 0, -4, 7.5, 2], list(range(20, 0, -1)),
]


def replay(start, steps):
    """Rebuild the final array purely from recorded swap/set steps."""
    a = list(start)
    for s in steps:
        if s["op"] == "swap":
            a[s["i"]], a[s["j"]] = a[s["j"]], a[s["i"]]
        elif s["op"] == "set":
            a[s["i"]] = s["v"]
    return a


class SortingTests(unittest.TestCase):
    def test_sorts_match_python_sorted(self):
        rng = random.Random(1)
        cases = SAMPLES + [[rng.randint(-50, 50) for _ in range(rng.randint(0, 80))]
                           for _ in range(60)]
        for key in SORTS:
            for data in cases:
                _, out = run_counted(key, data)
                self.assertEqual(out, sorted(data), f"{key} on {data}")

    def test_recorded_steps_reproduce_the_result(self):
        rng = random.Random(2)
        for key in SORTS:
            for _ in range(25):
                data = [rng.randint(0, 30) for _ in range(rng.randint(1, 40))]
                rec, out = run_recorded(key, data)
                self.assertEqual(replay(data, rec.steps), sorted(data), key)
                self.assertEqual(out, sorted(data))

    def test_counter_and_recorder_agree(self):
        data = generate("random", 60, seed=3)
        for key in SORTS:
            stats, _ = run_counted(key, data)
            rec, _ = run_recorded(key, data)
            self.assertEqual((stats["comparisons"], stats["swaps"], stats["writes"]),
                             (rec.comparisons, rec.swaps, rec.writes), key)

    def test_stable_sorts_keep_equal_keys_in_order(self):
        # Sort pairs by first item only through a wrapper type.
        class K:
            def __init__(self, k, tag): self.k, self.tag = k, tag
            def __gt__(self, o): return self.k > o.k
            def __lt__(self, o): return self.k < o.k
            def __le__(self, o): return self.k <= o.k
        rng = random.Random(4)
        items = [K(rng.randint(0, 5), i) for i in range(40)]
        for key in SORTS:
            if not CATALOG[key]["stable"]:
                continue
            _, out = run_counted(key, items)
            self.assertEqual([x.k for x in out], sorted(x.k for x in items))
            for a, b in zip(out, out[1:]):
                if a.k == b.k:
                    self.assertLess(a.tag, b.tag, f"{key} is not stable")


class CaseAnalysisTests(unittest.TestCase):
    n = 64

    def cmp_swaps(self, key, case):
        data, _ = case_input(key, case, self.n)
        s, _ = run_counted(key, data)
        return s["comparisons"], s["swaps"]

    def test_bubble(self):
        self.assertEqual(self.cmp_swaps("bubble", "best"), (self.n - 1, 0))
        c, s = self.cmp_swaps("bubble", "worst")
        self.assertEqual(c, self.n * (self.n - 1) // 2)
        self.assertEqual(s, self.n * (self.n - 1) // 2)

    def test_insertion(self):
        self.assertEqual(self.cmp_swaps("insertion", "best"), (self.n - 1, 0))
        self.assertEqual(self.cmp_swaps("insertion", "worst")[0], self.n * (self.n - 1) // 2)

    def test_selection_always_quadratic_comparisons(self):
        expected = self.n * (self.n - 1) // 2
        for case in ("best", "average", "worst"):
            self.assertEqual(self.cmp_swaps("selection", case)[0], expected)
        self.assertEqual(self.cmp_swaps("selection", "best")[1], 0)

    def test_quick_worst_is_quadratic_and_best_is_much_smaller(self):
        worst = self.cmp_swaps("quick", "worst")[0]
        best = self.cmp_swaps("quick", "best")[0]
        self.assertEqual(worst, self.n * (self.n - 1) // 2)
        self.assertLess(best, worst / 4)

    def test_merge_worst_exceeds_best(self):
        self.assertGreater(self.cmp_swaps("merge", "worst")[0],
                           self.cmp_swaps("merge", "best")[0])
        self.assertLessEqual(self.cmp_swaps("merge", "worst")[0],
                             self.n * 6)  # n*log2(n)

    def test_search_cases(self):
        for key in SEARCHES:
            data, targets = case_input(key, "best", self.n)
            s, idx = run_counted(key, data, targets[0])
            self.assertEqual(s["comparisons"], 1, key)
            self.assertGreaterEqual(idx, 0)
        data, targets = case_input("linear", "worst", self.n)
        self.assertEqual(run_counted("linear", data, targets[0])[0]["comparisons"], self.n)
        data, targets = case_input("binary", "worst", self.n)
        self.assertLessEqual(run_counted("binary", data, targets[0])[0]["comparisons"], 7)


class SearchTests(unittest.TestCase):
    def test_search_results(self):
        rng = random.Random(5)
        for _ in range(100):
            data = sorted(rng.sample(range(100), rng.randint(0, 30)))
            tg = rng.randint(0, 100)
            for key in SEARCHES:
                _, idx = run_counted(key, data, tg)
                if tg in data:
                    self.assertEqual(data[idx], tg, key)
                else:
                    self.assertEqual(idx, -1, key)

    def test_binary_is_logarithmic(self):
        data = list(range(1, 1025))
        s, _ = run_counted("binary", data, 1025)
        self.assertLessEqual(s["comparisons"], 11)


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def call(self, path, body=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        req = urllib.request.Request(
            url, data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_catalog(self):
        st, d = self.call("/api/algorithms")
        self.assertEqual(st, 200)
        self.assertEqual(set(d["order"]), set(CATALOG))

    def test_run_sort(self):
        st, d = self.call("/api/run", {"algo": "quick", "data": [5, 2, 9, 1]})
        self.assertEqual(st, 200)
        self.assertEqual(d["result"]["sorted"], [1, 2, 5, 9])
        self.assertEqual(replay(d["start"], d["steps"]), [1, 2, 5, 9])

    def test_run_binary_autosorts(self):
        st, d = self.call("/api/run", {"algo": "binary", "data": [9, 1, 5], "target": 5})
        self.assertEqual(st, 200)
        self.assertTrue(d["autosorted"])
        self.assertEqual(d["start"], [1, 5, 9])
        self.assertEqual(d["result"], {"found": True, "index": 1})

    def test_bad_input_is_a_clear_error(self):
        st, d = self.call("/api/run", {"algo": "bubble", "data": [1, "x"]})
        self.assertEqual(st, 400)
        self.assertIn("not a number", d["error"])
        st, d = self.call("/api/run", {"algo": "nope", "data": [1]})
        self.assertEqual(st, 400)
        st, d = self.call("/api/run", {"algo": "linear", "data": [1, 2]})
        self.assertEqual(st, 400)

    def test_too_many_steps(self):
        data = list(range(150, 0, -1))
        st, d = self.call("/api/run", {"algo": "bubble", "data": data})
        # 150 reversed ~ 11k compares + 11k swaps: fits.
        self.assertEqual(st, 200)
        st, d = self.call("/api/run", {"algo": "bubble", "data": list(range(151))})
        self.assertEqual(st, 400)

    def test_compare_benchmark_cases(self):
        st, d = self.call("/api/compare", {"data": generate("random", 100)})
        self.assertEqual(st, 200)
        self.assertEqual(set(d["results"]), set(SORTS))
        st, d = self.call("/api/benchmark", {"mode": "sort", "sizes": [20, 40]})
        self.assertEqual(st, 200)
        self.assertEqual(len(d["results"]["merge"]), 2)
        st, d = self.call("/api/benchmark", {"mode": "search", "sizes": [100, 1000]})
        self.assertEqual(st, 200)
        self.assertLess(d["results"]["binary"][1]["comparisons"],
                        d["results"]["linear"][1]["comparisons"])
        st, d = self.call("/api/cases", {"algo": "quick", "sizes": [16, 32]})
        self.assertEqual(st, 200)
        self.assertEqual(set(d["cases"]), {"best", "average", "worst"})

    def test_static_files_and_traversal(self):
        url = f"http://127.0.0.1:{self.port}/"
        try:
            with urllib.request.urlopen(url) as r:
                self.assertEqual(r.status, 200)
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 404)   # before the UI exists
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}/..%2fapp.py")
        with self.assertRaises(urllib.error.HTTPError):
            urllib.request.urlopen(req)


if __name__ == "__main__":
    unittest.main()
