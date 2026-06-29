#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Summarize an exported LSAE browser session JSON file.")
    parser.add_argument("session_path", type=Path)
    args = parser.parse_args()

    payload = json.loads(args.session_path.read_text())
    history = payload.get("history", [])
    snapshot = payload.get("snapshot", {})

    prices = [point["price"] for point in history if "price" in point]
    emas = [point["ema"] for point in history if "ema" in point]
    vwaps = [point["vwap"] for point in history if "vwap" in point]

    print("FluxCore session report")
    print("==================================================")
    print(f"source mode: {payload.get('sourceMode', 'unknown')}")
    print(f"session started: {payload.get('sessionStartedAt', 'unknown')}")
    print(f"summary: {payload.get('summary', 'n/a')}")
    print()
    print(f"history points: {len(history)}")
    if prices:
        print(f"price range: {min(prices):.4f} -> {max(prices):.4f}")
        print(f"price mean: {statistics.mean(prices):.4f}")
    if emas:
        print(f"ema mean: {statistics.mean(emas):.4f}")
    if vwaps:
        print(f"vwap mean: {statistics.mean(vwaps):.4f}")
    print()
    print("terminal snapshot")
    for key in [
        "tickCount",
        "droppedTicks",
        "lastPrice",
        "ema",
        "rollingVwap",
        "rollingPriceSigma",
        "signedVolumeImbalance",
        "yangZhangVolatility",
        "spreadBps",
        "queueUtilization",
        "maxQueueDepthSeen",
    ]:
        if key in snapshot:
            print(f"  {key}: {snapshot[key]}")


if __name__ == "__main__":
    main()
