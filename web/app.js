import { createBridge } from "./engine_bridge.js";
const STORAGE_KEY = "lsae.session.v1";
function requireElement(id) {
    const element = document.getElementById(id);
    if (!(element instanceof HTMLElement)) {
        throw new Error(`Missing required element: ${id}`);
    }
    return element;
}
const els = {
    dashboardView: requireElement("dashboard-view"),
    benchmarksView: requireElement("benchmarks-view"),
    viewDashboard: requireElement("view-dashboard"),
    viewBenchmarks: requireElement("view-benchmarks"),
    toggle: requireElement("toggle-stream"),
    burst: requireElement("burst-button"),
    exportRun: requireElement("export-run"),
    resetSession: requireElement("reset-session"),
    ticksPerFrame: requireElement("ticks-per-frame"),
    emaAlpha: requireElement("ema-alpha"),
    sourceMode: requireElement("source-mode"),
    csvFile: requireElement("csv-file"),
    replayProgress: requireElement("replay-progress"),
    sourceHint: requireElement("source-hint"),
    status: requireElement("status-pill"),
    backend: requireElement("backend-label"),
    simd: requireElement("simd-label"),
    lastPrice: requireElement("last-price"),
    ema: requireElement("ema-value"),
    vwap: requireElement("vwap-value"),
    yz: requireElement("yz-value"),
    sigma: requireElement("sigma-value"),
    imbalance: requireElement("imbalance-value"),
    bid: requireElement("bid-value"),
    ask: requireElement("ask-value"),
    spread: requireElement("spread-value"),
    microprice: requireElement("microprice-value"),
    tickCount: requireElement("tick-count"),
    dropCount: requireElement("drop-count"),
    tickWindow: requireElement("tick-window"),
    barWindow: requireElement("bar-window"),
    queueUtil: requireElement("queue-util-value"),
    queueDepth: requireElement("queue-depth-value"),
    maxQueueDepth: requireElement("max-queue-depth-value"),
    lastDrain: requireElement("last-drain-value"),
    tradeSide: requireElement("trade-side-value"),
    sessionSummary: requireElement("session-summary"),
    canvas: requireElement("price-canvas"),
    benchmarkCanvas: requireElement("benchmark-canvas"),
    log: requireElement("snapshot-log"),
    benchmarkBridge: requireElement("benchmark-bridge"),
    latencySampleCount: requireElement("latency-sample-count"),
    benchmarkBurstDepth: requireElement("benchmark-burst-depth"),
    benchLatencyAvg: requireElement("bench-latency-avg"),
    benchLatencyP95: requireElement("bench-latency-p95"),
    benchThroughput: requireElement("bench-throughput"),
    benchQueueUtil: requireElement("bench-queue-util"),
    benchQueuePeak: requireElement("bench-queue-peak"),
    benchLastDrain: requireElement("bench-last-drain"),
    benchCurrentDepth: requireElement("bench-current-depth"),
    benchMaxDepth: requireElement("bench-max-depth"),
    benchStatus: requireElement("bench-status"),
    benchmarkLog: requireElement("benchmark-log"),
};
const canvasContext = els.canvas.getContext("2d");
if (!canvasContext) {
    throw new Error("Could not initialize chart canvas.");
}
const ctx = canvasContext;
const benchmarkCanvasContext = els.benchmarkCanvas.getContext("2d");
if (!benchmarkCanvasContext) {
    throw new Error("Could not initialize benchmark canvas.");
}
const benchmarkCtx = benchmarkCanvasContext;
const history = [];
const logEntries = [];
const benchmarkLogEntries = [];
const state = {
    running: false,
    frameHandle: 0,
    bridge: null,
    tickTs: 1_710_000_000_000_000,
    price: 100,
    spread: 0.02,
    sourceMode: "synthetic",
    csvTicks: [],
    csvIndex: 0,
    eventSource: null,
    serverConnected: false,
    sessionStartedAt: Date.now(),
    activeView: "dashboard",
    enqueueSamples: [],
    latencySamplesNs: [],
    throughputWindow: [],
    peakQueueUtilization: 0,
};
function bridge() {
    if (!state.bridge) {
        throw new Error("Bridge not ready.");
    }
    return state.bridge;
}
function loadStoredSession() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    }
    catch (_error) {
        return null;
    }
}
function saveStoredSession() {
    const payload = {
        sourceMode: state.sourceMode,
        ticksPerFrame: Number(els.ticksPerFrame.value),
        emaAlpha: Number(els.emaAlpha.value),
        history: history.slice(-240),
        logs: logEntries.slice(0, 16),
        sessionStartedAt: state.sessionStartedAt,
        summary: els.sessionSummary.textContent ?? "",
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}
function sideLabel(side) {
    if (side > 0)
        return "buyer-initiated";
    if (side < 0)
        return "seller-initiated";
    return "neutral";
}
function inferSide(previousPrice, nextPrice) {
    if (nextPrice > previousPrice)
        return 1;
    if (nextPrice < previousPrice)
        return -1;
    return Math.random() > 0.5 ? 1 : -1;
}
function generateQuoteAround(price) {
    const halfSpread = Math.max(0.0025, state.spread * (0.65 + Math.random() * 0.55));
    return {
        bidPrice: price - halfSpread,
        askPrice: price + halfSpread,
    };
}
function randomTick() {
    const previousPrice = state.price;
    state.price = Math.max(1, state.price + (Math.random() - 0.5) * 0.9);
    state.spread = Math.max(0.005, 0.012 + Math.abs(Math.random() - 0.5) * 0.03);
    state.tickTs += 25_000_000;
    const { bidPrice, askPrice } = generateQuoteAround(state.price);
    return {
        timestampNs: state.tickTs,
        price: state.price,
        size: 10 + Math.random() * 390,
        bidPrice,
        askPrice,
        side: inferSide(previousPrice, state.price),
    };
}
function normalizeTimestamp(rawValue) {
    const numeric = Number(rawValue);
    if (!Number.isFinite(numeric)) {
        return null;
    }
    if (numeric > 1e15)
        return Math.round(numeric);
    if (numeric > 1e12)
        return Math.round(numeric * 1e3);
    if (numeric > 1e9)
        return Math.round(numeric * 1e6);
    return Math.round(numeric * 1e9);
}
function parseSide(rawValue) {
    const normalized = String(rawValue ?? "").trim().toLowerCase();
    if (["buy", "b", "bid", "1", "+1"].includes(normalized))
        return 1;
    if (["sell", "s", "ask", "-1"].includes(normalized))
        return -1;
    const numeric = Number(rawValue);
    if (numeric > 0)
        return 1;
    if (numeric < 0)
        return -1;
    return 0;
}
function parseCsvText(text) {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (lines.length === 0) {
        return [];
    }
    const firstColumns = lines[0].split(",").map((cell) => cell.trim().toLowerCase());
    const hasHeader = firstColumns.some((cell) => ["timestamp", "timestamp_ns", "time", "price", "size", "volume", "bid_price", "ask_price", "side"].includes(cell));
    const dataLines = hasHeader ? lines.slice(1) : lines;
    const header = hasHeader ? firstColumns : ["timestamp", "price", "size", "bid_price", "ask_price", "side"];
    const find = (choices, fallback) => {
        const index = header.findIndex((cell) => choices.includes(cell));
        return index >= 0 ? index : fallback;
    };
    const timestampIndex = find(["timestamp_ns", "timestamp", "time", "ts"], 0);
    const priceIndex = find(["price", "px"], 1);
    const sizeIndex = find(["size", "volume", "qty", "quantity"], 2);
    const bidIndex = find(["bid_price", "bid", "best_bid"], -1);
    const askIndex = find(["ask_price", "ask", "best_ask"], -1);
    const sideIndex = find(["side", "aggressor", "trade_side"], -1);
    let previousPrice = state.price;
    const ticks = [];
    for (const line of dataLines) {
        const cells = line.split(",").map((cell) => cell.trim());
        const timestampNs = normalizeTimestamp(cells[timestampIndex]);
        const price = Number(cells[priceIndex]);
        const size = Number(cells[sizeIndex] ?? 1);
        if (timestampNs == null || !Number.isFinite(price) || !Number.isFinite(size)) {
            continue;
        }
        const bidPrice = bidIndex >= 0 && Number.isFinite(Number(cells[bidIndex])) ? Number(cells[bidIndex]) : price - 0.01;
        const askPrice = askIndex >= 0 && Number.isFinite(Number(cells[askIndex])) ? Number(cells[askIndex]) : price + 0.01;
        const side = sideIndex >= 0 ? parseSide(cells[sideIndex]) : inferSide(previousPrice, price);
        previousPrice = price;
        ticks.push({ timestampNs, price, size, bidPrice, askPrice, side });
    }
    return ticks;
}
function updateStatus(text, tone = "info") {
    els.status.textContent = text;
    els.status.style.color =
        tone === "live" ? "var(--accent-strong)" : tone === "warn" ? "var(--warning)" : "var(--accent)";
}
function setSourceHint(text) {
    els.sourceHint.textContent = text;
}
function updateReplayProgress() {
    if (state.sourceMode === "csv") {
        els.replayProgress.textContent =
            state.csvTicks.length === 0
                ? "CSV not loaded"
                : `${state.csvIndex.toLocaleString()} / ${state.csvTicks.length.toLocaleString()} replayed`;
        return;
    }
    if (state.sourceMode === "server") {
        els.replayProgress.textContent = state.serverConnected ? "server stream attached" : "awaiting server stream";
        return;
    }
    els.replayProgress.textContent = "synthetic generator live";
}
function renderMetrics(snapshot) {
    els.lastPrice.textContent = snapshot.lastPrice.toFixed(4);
    els.ema.textContent = snapshot.ema.toFixed(4);
    els.vwap.textContent = snapshot.rollingVwap.toFixed(4);
    els.yz.textContent = snapshot.yangZhangVolatility.toFixed(6);
    els.sigma.textContent = snapshot.rollingPriceSigma.toFixed(4);
    els.imbalance.textContent = snapshot.signedVolumeImbalance.toFixed(3);
    els.bid.textContent = snapshot.lastBid.toFixed(4);
    els.ask.textContent = snapshot.lastAsk.toFixed(4);
    els.spread.textContent = snapshot.spreadBps.toFixed(2);
    els.microprice.textContent = snapshot.microprice.toFixed(4);
    els.tickCount.textContent = snapshot.tickCount.toLocaleString();
    els.dropCount.textContent = snapshot.droppedTicks.toLocaleString();
    els.tickWindow.textContent = String(snapshot.activeTickWindow);
    els.barWindow.textContent = String(snapshot.activeBarWindow);
    els.queueUtil.textContent = `${(snapshot.queueUtilization * 100).toFixed(1)}%`;
    els.queueDepth.textContent = String(snapshot.currentQueueDepth);
    els.maxQueueDepth.textContent = String(snapshot.maxQueueDepthSeen);
    els.lastDrain.textContent = String(snapshot.lastDrainSize);
    els.tradeSide.textContent = sideLabel(snapshot.lastTradeSide);
    els.simd.textContent = snapshot.simdBackend;
    const elapsedMinutes = Math.max((Date.now() - state.sessionStartedAt) / 60000, 1 / 60);
    const throughput = snapshot.tickCount / (elapsedMinutes * 60);
    const regime = snapshot.spreadBps > 2.5 ? "wide spread regime" : snapshot.rollingPriceSigma > 0.6 ? "volatile tape" : "calm tape";
    els.sessionSummary.textContent =
        `Processed ${snapshot.tickCount.toLocaleString()} ticks at roughly ${throughput.toFixed(0)} ticks/sec. ` +
            `Current flow is ${sideLabel(snapshot.lastTradeSide)}, queue utilization is ${(snapshot.queueUtilization * 100).toFixed(1)}%, and the tape reads as ${regime}.`;
}
function renderLogs() {
    els.log.innerHTML = logEntries
        .map((entry) => `
    <article class="log-entry">
      <strong>${entry.label}</strong>
      <p>${entry.text}</p>
    </article>
  `)
        .join("");
}
function renderBenchmarkLogs() {
    els.benchmarkLog.innerHTML = benchmarkLogEntries
        .map((entry) => `
    <article class="log-entry">
      <strong>${entry.label}</strong>
      <p>${entry.text}</p>
    </article>
  `)
        .join("");
}
function pushLog(label, text) {
    logEntries.unshift({ label, text });
    if (logEntries.length > 16) {
        logEntries.pop();
    }
    renderLogs();
}
function pushBenchmarkLog(label, text) {
    benchmarkLogEntries.unshift({ label, text });
    if (benchmarkLogEntries.length > 16) {
        benchmarkLogEntries.pop();
    }
    renderBenchmarkLogs();
}
function drawChart() {
    const width = els.canvas.width;
    const height = els.canvas.height;
    ctx.clearRect(0, 0, width, height);
    if (history.length < 2) {
        return;
    }
    const values = history.flatMap((item) => [item.price, item.ema, item.vwap, item.bid, item.ask]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = Math.max(max - min, 0.0001);
    ctx.strokeStyle = "rgba(152, 180, 200, 0.18)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i += 1) {
        const y = (height / 5) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
    }
    const trace = (key, color, widthPx = 2.3) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = widthPx;
        ctx.beginPath();
        history.forEach((point, index) => {
            const x = (index / Math.max(history.length - 1, 1)) * (width - 20) + 10;
            const y = height - (((point[key] - min) / range) * (height - 24) + 12);
            if (index === 0) {
                ctx.moveTo(x, y);
            }
            else {
                ctx.lineTo(x, y);
            }
        });
        ctx.stroke();
    };
    trace("bid", "rgba(105, 214, 255, 0.35)", 1.3);
    trace("ask", "rgba(255, 179, 107, 0.35)", 1.3);
    trace("price", "#69d6ff");
    trace("ema", "#1ee2a1");
    trace("vwap", "#ffb36b");
}
function drawBenchmarkChart() {
    const width = els.benchmarkCanvas.width;
    const height = els.benchmarkCanvas.height;
    benchmarkCtx.clearRect(0, 0, width, height);
    if (state.latencySamplesNs.length < 2) {
        return;
    }
    const values = state.latencySamplesNs.slice(-180);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = Math.max(max - min, 1);
    benchmarkCtx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    benchmarkCtx.lineWidth = 1;
    for (let i = 1; i <= 4; i += 1) {
        const y = (height / 5) * i;
        benchmarkCtx.beginPath();
        benchmarkCtx.moveTo(0, y);
        benchmarkCtx.lineTo(width, y);
        benchmarkCtx.stroke();
    }
    benchmarkCtx.strokeStyle = "rgba(255,255,255,0.92)";
    benchmarkCtx.lineWidth = 2;
    benchmarkCtx.beginPath();
    values.forEach((value, index) => {
        const x = (index / Math.max(values.length - 1, 1)) * (width - 20) + 10;
        const y = height - (((value - min) / range) * (height - 24) + 12);
        if (index === 0) {
            benchmarkCtx.moveTo(x, y);
        }
        else {
            benchmarkCtx.lineTo(x, y);
        }
    });
    benchmarkCtx.stroke();
}
function appendSnapshot(snapshot) {
    history.push({
        price: snapshot.lastPrice,
        ema: snapshot.ema,
        vwap: snapshot.rollingVwap,
        bid: snapshot.lastBid || snapshot.lastPrice,
        ask: snapshot.lastAsk || snapshot.lastPrice,
    });
    if (history.length > 240) {
        history.shift();
    }
}
function refreshFromBridge(logLabel = null, logText = null) {
    const snapshot = bridge().snapshot();
    appendSnapshot(snapshot);
    renderMetrics(snapshot);
    drawChart();
    updateBenchmarkMetrics(snapshot);
    drawBenchmarkChart();
    updateReplayProgress();
    if (logLabel && logText) {
        pushLog(logLabel, logText);
    }
    else if (snapshot.tickCount % 2048 < Math.max(Number(els.ticksPerFrame.value), 1)) {
        pushLog(`tick ${snapshot.tickCount.toLocaleString()}`, `EMA ${snapshot.ema.toFixed(4)} · VWAP ${snapshot.rollingVwap.toFixed(4)} · spread ${snapshot.spreadBps.toFixed(2)} bps · imbalance ${snapshot.signedVolumeImbalance.toFixed(3)}`);
    }
    saveStoredSession();
}
function updateBenchmarkMetrics(snapshot) {
    state.peakQueueUtilization = Math.max(state.peakQueueUtilization, snapshot.queueUtilization);
    const nowMs = performance.now();
    state.throughputWindow.push({ timestampMs: nowMs, tickCount: snapshot.tickCount });
    while (state.throughputWindow.length > 120) {
        state.throughputWindow.shift();
    }
    const first = state.throughputWindow[0];
    const last = state.throughputWindow[state.throughputWindow.length - 1];
    const throughput = state.throughputWindow.length > 1 && last.timestampMs > first.timestampMs
        ? ((last.tickCount - first.tickCount) * 1000) / (last.timestampMs - first.timestampMs)
        : 0;
    const samples = state.latencySamplesNs.slice(-240);
    const sorted = [...samples].sort((a, b) => a - b);
    const avg = samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0;
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
    els.benchmarkBridge.textContent = bridge().isWasm() ? "C++ WASM bridge" : "TypeScript mirror";
    els.latencySampleCount.textContent = samples.length.toLocaleString();
    els.benchmarkBurstDepth.textContent = snapshot.maxQueueDepthSeen.toLocaleString();
    els.benchLatencyAvg.textContent = Math.round(avg).toLocaleString();
    els.benchLatencyP95.textContent = Math.round(p95).toLocaleString();
    els.benchThroughput.textContent = Math.round(throughput).toLocaleString();
    els.benchQueueUtil.textContent = `${(snapshot.queueUtilization * 100).toFixed(1)}%`;
    els.benchQueuePeak.textContent = `${(state.peakQueueUtilization * 100).toFixed(1)}%`;
    els.benchLastDrain.textContent = snapshot.lastDrainSize.toLocaleString();
    els.benchCurrentDepth.textContent = snapshot.currentQueueDepth.toLocaleString();
    els.benchMaxDepth.textContent = snapshot.maxQueueDepthSeen.toLocaleString();
    els.benchStatus.textContent =
        `Round-trip latency samples are tracking live queue behavior; current throughput is ${Math.round(throughput).toLocaleString()} ticks/s.`;
}
function feedSynthetic(count) {
    for (let i = 0; i < count; i += 1) {
        state.enqueueSamples.push(performance.now());
        bridge().ingestTick(randomTick());
    }
}
function feedCsv(count) {
    if (state.csvTicks.length === 0) {
        updateStatus("load a CSV first", "warn");
        state.running = false;
        els.toggle.textContent = "Start stream";
        return;
    }
    let fed = 0;
    while (fed < count && state.csvIndex < state.csvTicks.length) {
        state.enqueueSamples.push(performance.now());
        bridge().ingestTick(state.csvTicks[state.csvIndex]);
        state.csvIndex += 1;
        fed += 1;
    }
    if (state.csvIndex >= state.csvTicks.length) {
        state.running = false;
        els.toggle.textContent = "Start stream";
        updateStatus("csv replay complete", "warn");
        pushLog("replay finished", `Consumed ${state.csvTicks.length.toLocaleString()} CSV ticks into the engine.`);
    }
}
function ensureServerSource() {
    if (state.eventSource) {
        return;
    }
    try {
        state.eventSource = new EventSource("/api/ticks");
    }
    catch (_error) {
        state.serverConnected = false;
        updateReplayProgress();
        setSourceHint("Run the local dev server to use the live stream source.");
        return;
    }
    state.eventSource.addEventListener("open", () => {
        state.serverConnected = true;
        updateReplayProgress();
        setSourceHint("Server stream is connected and feeding quote-aware ticks into the queue.");
        updateStatus("server stream connected", "live");
    });
    state.eventSource.addEventListener("error", () => {
        state.serverConnected = false;
        updateReplayProgress();
        setSourceHint("Server stream unavailable. Use synthetic or CSV replay, or start the local server.");
    });
    state.eventSource.addEventListener("tick", (event) => {
        const tick = JSON.parse(event.data);
        state.enqueueSamples.push(performance.now());
        bridge().ingestTick(tick);
    });
}
function closeServerSource() {
    if (state.eventSource) {
        state.eventSource.close();
        state.eventSource = null;
    }
    state.serverConnected = false;
}
function pumpFrame() {
    if (!state.running) {
        return;
    }
    const perFrame = Number(els.ticksPerFrame.value);
    if (state.sourceMode === "synthetic") {
        feedSynthetic(perFrame);
    }
    else if (state.sourceMode === "csv") {
        feedCsv(perFrame);
    }
    else if (state.sourceMode === "server") {
        ensureServerSource();
    }
    const drained = bridge().drain();
    if (drained > 0) {
        const nowNs = performance.now() * 1_000_000;
        const drainedSamples = state.enqueueSamples.splice(0, drained);
        for (const sample of drainedSamples) {
            state.latencySamplesNs.push(Math.max(0, nowNs - sample * 1_000_000));
        }
        if (state.latencySamplesNs.length > 720) {
            state.latencySamplesNs.splice(0, state.latencySamplesNs.length - 720);
        }
    }
    refreshFromBridge();
    if (state.running) {
        state.frameHandle = requestAnimationFrame(pumpFrame);
    }
}
function toggleStream() {
    state.running = !state.running;
    els.toggle.textContent = state.running ? "Pause stream" : "Start stream";
    updateStatus(state.running ? "live stream active" : "idle", state.running ? "live" : "info");
    if (state.running) {
        pumpFrame();
    }
    else {
        cancelAnimationFrame(state.frameHandle);
    }
}
function injectBurst() {
    if (state.sourceMode === "server") {
        updateStatus("server stream owns the feed", "warn");
        return;
    }
    if (state.sourceMode === "csv") {
        feedCsv(4096);
    }
    else {
        feedSynthetic(4096);
    }
    const drained = bridge().drain();
    if (drained > 0) {
        const nowNs = performance.now() * 1_000_000;
        const drainedSamples = state.enqueueSamples.splice(0, drained);
        for (const sample of drainedSamples) {
            state.latencySamplesNs.push(Math.max(0, nowNs - sample * 1_000_000));
        }
    }
    refreshFromBridge("burst injected", `Processed a 4,096-tick ${state.sourceMode} burst through the queue.`);
    pushBenchmarkLog("burst benchmark", `Burst hit ${bridge().snapshot().maxQueueDepthSeen.toLocaleString()} queue depth with peak utilization ${(state.peakQueueUtilization * 100).toFixed(1)}%.`);
    updateStatus("burst injected", "warn");
}
async function handleCsvUpload(event) {
    const input = event.currentTarget;
    const file = input?.files?.[0];
    if (!file) {
        return;
    }
    const text = await file.text();
    const ticks = parseCsvText(text);
    if (ticks.length === 0) {
        updateStatus("csv parse failed", "warn");
        pushLog("csv load failed", "No valid timestamp/price/size rows were detected.");
        return;
    }
    state.csvTicks = ticks;
    state.csvIndex = 0;
    state.sourceMode = "csv";
    els.sourceMode.value = "csv";
    updateReplayProgress();
    setSourceHint(`Loaded ${ticks.length.toLocaleString()} ticks from ${file.name}. Replay advances through the captured feed.`);
    pushLog("csv loaded", `Loaded ${ticks.length.toLocaleString()} rows from ${file.name}.`);
    updateStatus("csv ready");
    saveStoredSession();
}
function handleSourceChange() {
    state.sourceMode = els.sourceMode.value;
    if (state.sourceMode !== "server") {
        closeServerSource();
    }
    if (state.sourceMode === "synthetic") {
        setSourceHint("Synthetic mode uses a quote-aware random-walk generator to stress the engine.");
    }
    else if (state.sourceMode === "csv") {
        setSourceHint(state.csvTicks.length > 0
            ? "CSV replay is loaded. Start the stream to advance through the captured ticks."
            : "Upload a CSV with timestamp, price, size, and optional bid/ask/side columns to replay a captured feed.");
    }
    else {
        ensureServerSource();
    }
    updateReplayProgress();
    saveStoredSession();
}
function exportRun() {
    const payload = {
        exportedAt: new Date().toISOString(),
        sourceMode: state.sourceMode,
        sessionStartedAt: new Date(state.sessionStartedAt).toISOString(),
        settings: {
            ticksPerFrame: Number(els.ticksPerFrame.value),
            emaAlphaPercent: Number(els.emaAlpha.value),
        },
        summary: els.sessionSummary.textContent ?? "",
        history,
        logs: logEntries,
        benchmarkLogs: benchmarkLogEntries,
        latencySamplesNs: state.latencySamplesNs.slice(-240),
        snapshot: bridge().snapshot(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "lsae-session-export.json";
    anchor.click();
    URL.revokeObjectURL(url);
}
function resetSession() {
    localStorage.removeItem(STORAGE_KEY);
    history.length = 0;
    logEntries.length = 0;
    state.csvTicks = [];
    state.csvIndex = 0;
    state.sessionStartedAt = Date.now();
    state.enqueueSamples = [];
    state.latencySamplesNs = [];
    state.throughputWindow = [];
    state.peakQueueUtilization = 0;
    benchmarkLogEntries.length = 0;
    renderLogs();
    renderBenchmarkLogs();
    updateStatus("session reset", "warn");
    renderMetrics(bridge().snapshot());
    drawChart();
    updateBenchmarkMetrics(bridge().snapshot());
    drawBenchmarkChart();
}
function setActiveView(view) {
    state.activeView = view;
    const dashboardActive = view === "dashboard";
    els.dashboardView.classList.toggle("is-active", dashboardActive);
    els.benchmarksView.classList.toggle("is-active", !dashboardActive);
    els.viewDashboard.classList.toggle("is-active", dashboardActive);
    els.viewBenchmarks.classList.toggle("is-active", !dashboardActive);
}
function bindControls() {
    els.viewDashboard.addEventListener("click", () => setActiveView("dashboard"));
    els.viewBenchmarks.addEventListener("click", () => setActiveView("benchmarks"));
    els.toggle.addEventListener("click", toggleStream);
    els.burst.addEventListener("click", injectBurst);
    els.exportRun.addEventListener("click", exportRun);
    els.resetSession.addEventListener("click", resetSession);
    els.emaAlpha.addEventListener("input", () => {
        bridge().setEmaAlpha(Number(els.emaAlpha.value) / 100);
        saveStoredSession();
    });
    els.ticksPerFrame.addEventListener("input", saveStoredSession);
    els.csvFile.addEventListener("change", (event) => void handleCsvUpload(event));
    els.sourceMode.addEventListener("change", handleSourceChange);
}
async function boot() {
    state.bridge = await createBridge();
    els.backend.textContent = bridge().backendLabel();
    const stored = loadStoredSession();
    if (stored) {
        els.sourceMode.value = stored.sourceMode;
        els.ticksPerFrame.value = String(stored.ticksPerFrame);
        els.emaAlpha.value = String(stored.emaAlpha);
        state.sourceMode = stored.sourceMode;
        state.sessionStartedAt = stored.sessionStartedAt;
        history.push(...stored.history.slice(-240));
        logEntries.push(...stored.logs.slice(0, 16));
        renderLogs();
        if (stored.summary) {
            els.sessionSummary.textContent = stored.summary;
        }
    }
    bindControls();
    setActiveView("dashboard");
    bridge().setEmaAlpha(Number(els.emaAlpha.value) / 100);
    handleSourceChange();
    const initialSnapshot = bridge().snapshot();
    renderMetrics(initialSnapshot);
    updateBenchmarkMetrics(initialSnapshot);
    drawChart();
    drawBenchmarkChart();
    updateReplayProgress();
    updateStatus("ready");
}
void boot();
