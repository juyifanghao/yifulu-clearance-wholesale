"""Check paired evidence and print the benchmark table used in README.md."""
import json
import statistics
import sys
from pathlib import Path


def summarize(report):
    samples = report["samples"]
    pairs = report["pairs"]
    scenarios = ("page", "hot", "zero")
    paths = ("legacy", "countByMerchant")
    assert len(samples) == 2 * pairs * len(scenarios)
    print("| 场景 | 路径 | n | SELECT | 返回行 | 检查行 | 耗时中位 [最小, 最大] ms | 分配中位 MiB |")
    print("|---|---|---:|---:|---:|---:|---:|---:|")
    for scenario in scenarios:
        for path in paths:
            series = [s for s in samples if s["scenario"] == scenario and s["path"] == path]
            assert sorted(s["pair"] for s in series) == list(range(pairs))
            old = path == "legacy"
            for s in series:
                assert s["position"] == (s["pair"] + (0 if old else 1)) % 2
                assert s["selects"] == (report["activeRows"] // 100 + 1 if old else 1)
                assert s["rowsSent"] == (report["activeRows"] if old else len(report["expectedCounts"][scenario]))
                assert s["nanos"] > 0 and s["allocatedBytes"] >= 0 and s["rowsExamined"] >= s["rowsSent"]
            times = [s["nanos"] / 1e6 for s in series]
            allocations = [s["allocatedBytes"] / 2**20 for s in series]
            low, high = min(s["rowsExamined"] for s in series), max(s["rowsExamined"] for s in series)
            examined = str(low) if low == high else f"{low}–{high}"
            print(f"| {scenario} | {path} | {len(series)} | {series[0]['selects']} | {series[0]['rowsSent']}"
                  f" | {examined} | {statistics.median(times):.3f} [{min(times):.3f}, {max(times):.3f}]"
                  f" | {statistics.median(allocations):.4f} |")


if __name__ == "__main__":
    summarize(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
