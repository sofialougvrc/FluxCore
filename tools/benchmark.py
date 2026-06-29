#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import statistics
import subprocess
from pathlib import Path


def run_trial(binary: Path, ticks: int, tick_window: int, bar_window: int) -> tuple[dict, dict]:
    completed = subprocess.run(
        [str(binary), str(ticks), str(tick_window), str(bar_window)],
        check=True,
        capture_output=True,
        text=True,
    )
    lines = [line.strip() for line in completed.stdout.splitlines() if line.strip()]
    if len(lines) < 2:
        raise RuntimeError("Native demo did not emit the expected JSON lines.")
    snapshot = json.loads(lines[0])
    perf = json.loads(lines[1])
    return snapshot, perf


def main() -> None:
    parser = argparse.ArgumentParser(description="Run repeated native benchmarks for the streaming engine.")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--ticks", type=int, default=150000)
    parser.add_argument("--tick-window", type=int, default=4096)
    parser.add_argument("--bar-window", type=int, default=64)
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    binary = root / "build" / "native_demo"
    if not binary.exists():
        raise SystemExit("Build the native demo first with ./build_native.sh")

    throughputs: list[float] = []
    last_snapshot: dict | None = None

    for run_index in range(args.runs):
        snapshot, perf = run_trial(binary, args.ticks, args.tick_window, args.bar_window)
        last_snapshot = snapshot
        throughputs.append(float(perf["throughputTicksPerSecond"]))
        print(
            f"run {run_index + 1}: "
            f"{perf['throughputTicksPerSecond']:.2f} ticks/sec | "
            f"EMA {snapshot['ema']:.4f} | "
            f"VWAP {snapshot['rollingVwap']:.4f} | "
            f"Sigma {snapshot['rollingPriceSigma']:.4f} | "
            f"Spread {snapshot['spreadBps']:.2f} bps | "
            f"Imbalance {snapshot['signedVolumeImbalance']:.3f} | "
            f"Yang-Zhang {snapshot['yangZhangVolatility']:.6f}"
        )

    assert last_snapshot is not None
    print("\nsummary")
    print(f"  runs: {args.runs}")
    print(f"  simd backend: {last_snapshot['simdBackend']}")
    print(f"  mean throughput: {statistics.mean(throughputs):.2f} ticks/sec")
    print(f"  median throughput: {statistics.median(throughputs):.2f} ticks/sec")
    if len(throughputs) > 1:
        print(f"  stdev throughput: {statistics.pstdev(throughputs):.2f} ticks/sec")


if __name__ == "__main__":
    main()
