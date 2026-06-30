# FluxCore

A low-latency market microstructure analytics engine built around a native C++ streaming core and a browser-facing WebAssembly dashboard. It ingests live, replayed, and synthetic tick data, maintains rolling microstructure statistics in bounded memory, and exposes those signals through an interactive benchmarking and visualization interface.

Structured as a systems project first and a dashboard second: queue design, online estimators, memory discipline, and bridge architecture are treated as core engineering concerns rather than implementation details hidden behind a UI.

## Highlights

- Native C++ analytics core for streaming tick ingestion
- Lock-free single-producer single-consumer ring buffer
- Zero-allocation hot path with preallocated sliding windows
- Cache-line-aware queue state to reduce false sharing
- SIMD-aware VWAP recomputation path with `NEON` on Apple Silicon and `AVX2` on x86 targets
- WebAssembly bridge exposing the compiled core to the browser
- TypeScript dashboard with live telemetry and benchmark views
- Synthetic streaming, CSV replay, and local SSE feed modes
- Session persistence and JSON session export
- Native demo, native tests, and repeated benchmark tooling

## Signals and analytics

FluxCore maintains streaming metrics commonly used in market microstructure and short-horizon tape analysis:

- exponential moving average (EMA)
- rolling VWAP
- rolling tick-price dispersion
- signed volume imbalance
- spread in basis points
- microprice
- Yang-Zhang realized volatility over rolling OHLC bars
- queue depth, queue utilization, and drain telemetry

## Benchmark profile

On the current Apple M4 build path, the native benchmark harness recorded a mean throughput of **24.9 million ticks/sec across five runs** on **150,000-tick synthetic sequences**, with **zero dropped ticks** during the benchmark configuration used for reporting.

Synthetic benchmark streams use a **seeded quote-aware Gaussian random-walk generator** with randomized trade sizes and fixed timestamp spacing. They are intended for systems validation and repeatable stress testing rather than as a substitute for certified market data.

## Architecture

FluxCore is split into three layers:

1. **Native engine**
   - C++ queue, rolling windows, online estimators, telemetry
2. **Bridge layer**
   - WebAssembly export surface for browser execution
   - mirrored TypeScript runtime contract for fallback or inspection
3. **Interactive frontend**
   - live dashboard
   - benchmark view
   - CSV replay and local streaming controls

This structure keeps the computation layer separate from the interface layer, so the same engine contract can be exercised natively and in-browser.

## Repository layout

```text
FluxCore/
├── CMakeLists.txt
├── build_native.sh
├── cpp/
│   ├── include/
│   │   └── engine.hpp
│   ├── src/
│   │   ├── engine.cpp
│   │   ├── native_demo.cpp
│   │   └── wasm_exports.cpp
│   └── tests/
│       └── engine_tests.cpp
├── data/
│   └── sample_ticks.csv
├── python/
│   └── session_report.py
├── server/
│   └── dev-server.mjs
├── tools/
│   ├── benchmark.py
│   └── build_web.mjs
└── web/
    ├── app.ts
    ├── app.js
    ├── engine_bridge.ts
    ├── engine_bridge.js
    ├── engine_wasm.js
    ├── engine_wasm.wasm
    ├── engine_wasm.d.ts
    ├── index.html
    ├── styles.css
    └── tsconfig.json
```

## Native build

Build the native demo and test binaries:

```bash
cd /Users/sofiacardenasgarcia/Documents/Codex/FluxCore
./build_native.sh
```

Run the native demo:

```bash
./build/native_demo
```

Run native tests:

```bash
./build/engine_tests
```

The demo also accepts custom parameters:

```bash
./build/native_demo <total_ticks> <tick_window_capacity> <bar_window_capacity>
```

Example:

```bash
./build/native_demo 50000 2048 32
```

## Benchmarking

Run repeated native benchmark trials:

```bash
python3 tools/benchmark.py --runs 5 --ticks 150000 --tick-window 4096 --bar-window 64
```

The benchmark utility reports throughput and a terminal summary of final-state metrics such as VWAP, spread, imbalance, and Yang-Zhang volatility.

## Browser workflow

Install frontend tooling:

```bash
npm install
```

Compile the TypeScript browser layer:

```bash
npm run build:web
```

Run type checks:

```bash
npm run typecheck
```

Start the local development server:

```bash
npm run serve:dev
```

Then open:

```text
http://127.0.0.1:4173
```

The local server exposes:

- `/` for the dashboard
- `/api/health` for a basic health check
- `/api/ticks` for a synthetic SSE tick feed

## Dashboard capabilities

The browser interface supports:

- live synthetic streaming
- CSV replay from uploaded tick data
- local SSE streaming
- dashboard and benchmark views
- benchmark telemetry for latency, throughput, burst depth, and queue utilization
- session persistence through `localStorage`
- JSON session export for offline analysis

The dashboard attempts to load the compiled WebAssembly bridge first and uses the mirrored TypeScript runtime only as a fallback when necessary.

## Session reporting

After exporting a browser session as JSON:

```bash
python3 python/session_report.py /path/to/fluxcore-session.json
```

This produces a compact textual summary of the captured run.

## Optional CMake workflow

For a more standard native workflow:

```bash
cmake -S . -B cmake-build
cmake --build cmake-build
ctest --test-dir cmake-build
```

## Notes

- The queue is fixed-capacity and bounded by construction
- The hot ingest path is designed to avoid heap allocation
- Rolling state is maintained incrementally rather than recomputed from scratch
- Yang-Zhang volatility is derived from completed bars, not raw tick-to-tick noise
- Synthetic streams are intended for deterministic stress testing and benchmarking, not market-data certification
