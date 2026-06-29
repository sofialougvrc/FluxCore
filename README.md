# FluxCore

This project is a real-time market microstructure sandbox with a native C++ analytics core and a browser dashboard shaped around a future WebAssembly bridge.

What is implemented now:

- Lock-free single-producer single-consumer ring buffer
- Preallocated sliding tick window with rolling VWAP
- Online EMA updates
- Yang-Zhang realized volatility over rolling OHLC bars
- Rolling tick-price sigma
- Signed volume imbalance from buyer-initiated vs seller-initiated flow
- Quote-aware spread and microprice tracking
- Queue depth, queue utilization, and last drain telemetry
- Cache-line-padded queue indices to reduce false sharing
- SIMD-aware VWAP recomputation path with `NEON` on Apple Silicon and `AVX2` on x86 targets
- Native benchmark/demo executable
- Native invariant test binary
- Browser dashboard with real TypeScript source files and a compiler-driven JS build path
- CSV replay, synthetic quote-aware stream, and SSE server stream modes
- Local session persistence and JSON session export
- Python session report utility

What is not compiled yet on this machine:

- The actual `.wasm` bundle, because `em++` is not installed in this workspace

The bridge is already prepared in:

- `cpp/src/wasm_exports.cpp`
- `web/engine_bridge.ts`

Once Emscripten is available, the current browser layer can switch from the mirrored JavaScript engine to the compiled C++ core without changing the UI contract.

## Project layout

```text
FluxCore/
├── build_native.sh
├── cpp/
│   ├── include/engine.hpp
│   └── src/
│       ├── engine.cpp
│       ├── native_demo.cpp
│       └── wasm_exports.cpp
├── package.json
├── CMakeLists.txt
├── data/
│   └── sample_ticks.csv
├── python/
│   └── session_report.py
├── server/
│   └── dev-server.mjs
├── tools/
│   ├── build_web.mjs
│   └── benchmark.py
└── web/
    ├── app.js
    ├── app.ts
    ├── engine_bridge.js
    ├── engine_bridge.ts
    ├── index.html
    ├── styles.css
    └── tsconfig.json
```

## Native build

Build the C++ demo:

```bash
cd /Users/sofiacardenasgarcia/Documents/Codex/FluxCore
./build_native.sh
```

Run the demo:

```bash
./build/native_demo
./build/engine_tests
```

You can also pass:

```bash
./build/native_demo <total_ticks> <tick_window_capacity> <bar_window_capacity>
```

Example:

```bash
./build/native_demo 50000 2048 32
```

## Benchmark helper

Run several native trials and summarize throughput:

```bash
python3 tools/benchmark.py --runs 5 --ticks 150000 --tick-window 4096 --bar-window 64
```

## Session report helper

After exporting a browser session as JSON:

```bash
python3 python/session_report.py /path/to/lsae-session-export.json
```

## Browser dashboard

The browser UI is dependency-light on purpose. Right now it runs with the mirrored runtime in `web/app.js`, but it will attempt to load a compiled `engine_wasm.js` bridge first if one is present.

You now have three feed modes in the dashboard:

- synthetic generator
- CSV replay
- local SSE server stream

The dashboard also tracks:

- rolling sigma
- signed volume imbalance
- queue utilization and max depth
- spread and microprice
- session summary text
- exported session history for later analysis

Open it directly:

```bash
open /Users/sofiacardenasgarcia/Documents/Codex/FluxCore/web/index.html
```

Or serve it locally:

```bash
node server/dev-server.mjs
```

Then visit:

```text
http://127.0.0.1:4173
```

The local server exposes:

- `/` for the dashboard
- `/api/health` for a quick server check
- `/api/ticks` for a synthetic server-side SSE tick stream

You can also upload and replay a captured CSV directly in the browser. A sample file is included at `data/sample_ticks.csv`.

## TypeScript bridge workflow

This project now has real `.ts` source files for the browser layer. To compile them into the runtime `.js` files, install frontend dependencies first:

```bash
npm install
npm run build:web
```

Then you can also run:

```bash
npm run typecheck
```

## CMake workflow

If you want a cleaner native build on your machine:

```bash
cmake -S . -B cmake-build
cmake --build cmake-build
ctest --test-dir cmake-build
```

## Future WASM build

When Emscripten is installed, compile the C++ bridge like this:

```bash
em++ cpp/src/engine.cpp cpp/src/wasm_exports.cpp \
  -std=c++20 -O3 \
  -s WASM=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=1 \
  -s ENVIRONMENT=web \
  -s EXPORTED_FUNCTIONS=_engine_create,_engine_destroy,_engine_ingest,_engine_drain,_engine_set_ema_alpha,_engine_tick_count,_engine_dropped_ticks,_engine_last_price,_engine_ema,_engine_rolling_vwap,_engine_yang_zhang_volatility,_engine_active_tick_window,_engine_active_bar_window,_engine_simd_backend \
  -o web/engine_wasm.js
```

At that point, `web/app.js` will attempt to load the WASM bridge first and fall back to the mirrored runtime only if the module is absent.

## Notes on the implementation

- The SPSC queue is fixed-capacity and preallocated.
- The hot ingest path does not allocate.
- The rolling window uses bounded storage and incremental notional/volume updates.
- The Yang-Zhang estimator is updated from completed bars rather than raw ticks.
- The demo workload is synthetic and meant for systems validation, not market-data certification.
