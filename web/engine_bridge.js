function numericValue(value) {
    return typeof value === "bigint" ? Number(value) : value;
}
class SimulatedBridge {
    queueCapacity;
    tickWindowCapacity;
    barWindowCapacity;
    barIntervalNs;
    emaAlpha;
    queue = [];
    tickWindow = [];
    barWindow = [];
    activeBar = null;
    lastPrice = 0;
    lastBid = 0;
    lastAsk = 0;
    lastTradeSide = 0;
    tickCount = 0;
    droppedTicks = 0;
    ema = 0;
    hasEma = false;
    notional = 0;
    volume = 0;
    priceSum = 0;
    priceSquareSum = 0;
    buyVolume = 0;
    sellVolume = 0;
    previousClose = null;
    maxQueueDepthSeen = 0;
    lastDrainSize = 0;
    constructor(options = {}) {
        this.queueCapacity = options.queueCapacity ?? 4096;
        this.tickWindowCapacity = options.tickWindowCapacity ?? 2048;
        this.barWindowCapacity = options.barWindowCapacity ?? 32;
        this.barIntervalNs = options.barIntervalNs ?? 1_000_000_000;
        this.emaAlpha = options.emaAlpha ?? 0.08;
    }
    backendLabel() {
        return "TypeScript mirror";
    }
    isWasm() {
        return false;
    }
    setEmaAlpha(alpha) {
        this.emaAlpha = Math.max(0, Math.min(alpha, 1));
    }
    ingestTick(tick) {
        if (this.queue.length >= this.queueCapacity) {
            this.droppedTicks += 1;
            return false;
        }
        this.queue.push(tick);
        this.maxQueueDepthSeen = Math.max(this.maxQueueDepthSeen, this.queue.length);
        return true;
    }
    drain() {
        let drained = 0;
        while (this.queue.length > 0) {
            const tick = this.queue.shift();
            if (!tick) {
                break;
            }
            this.processTick(tick);
            drained += 1;
        }
        this.lastDrainSize = drained;
        return drained;
    }
    snapshot() {
        const rollingVwap = this.volume === 0 ? 0 : this.notional / this.volume;
        const spreadBps = this.lastBid > 0 && this.lastAsk > 0 && this.lastPrice > 0
            ? ((this.lastAsk - this.lastBid) / this.lastPrice) * 10000
            : 0;
        const microprice = this.lastBid > 0 && this.lastAsk > 0 ? (this.lastBid + this.lastAsk) * 0.5 : this.lastPrice;
        const totalSignedVolume = this.buyVolume + this.sellVolume;
        const priceSigma = this.tickWindow.length < 2
            ? 0
            : Math.sqrt(Math.max(0, this.priceSquareSum / this.tickWindow.length - (this.priceSum / this.tickWindow.length) ** 2));
        return {
            tickCount: this.tickCount,
            droppedTicks: this.droppedTicks,
            lastPrice: this.lastPrice,
            ema: this.ema,
            rollingVwap,
            rollingPriceSigma: priceSigma,
            signedVolumeImbalance: totalSignedVolume === 0 ? 0 : (this.buyVolume - this.sellVolume) / totalSignedVolume,
            yangZhangVolatility: this.yangZhangVolatility(),
            lastBid: this.lastBid,
            lastAsk: this.lastAsk,
            spreadBps,
            microprice,
            queueUtilization: this.queue.length / this.queueCapacity,
            activeTickWindow: this.tickWindow.length,
            activeBarWindow: this.barWindow.length,
            currentQueueDepth: this.queue.length,
            maxQueueDepthSeen: this.maxQueueDepthSeen,
            lastDrainSize: this.lastDrainSize,
            lastTradeSide: this.lastTradeSide,
            simdBackend: "TypeScript mirror",
        };
    }
    pushTickWindow(tick) {
        if (this.tickWindow.length === this.tickWindowCapacity) {
            const old = this.tickWindow.shift();
            if (old) {
                this.notional -= old.price * old.size;
                this.volume -= old.size;
                this.priceSum -= old.price;
                this.priceSquareSum -= old.price * old.price;
                if ((old.side ?? 0) > 0) {
                    this.buyVolume -= old.size;
                }
                else if ((old.side ?? 0) < 0) {
                    this.sellVolume -= old.size;
                }
            }
        }
        this.tickWindow.push(tick);
        this.notional += tick.price * tick.size;
        this.volume += tick.size;
        this.priceSum += tick.price;
        this.priceSquareSum += tick.price * tick.price;
        if ((tick.side ?? 0) > 0) {
            this.buyVolume += tick.size;
        }
        else if ((tick.side ?? 0) < 0) {
            this.sellVolume += tick.size;
        }
    }
    finalizeBar() {
        if (!this.activeBar || this.activeBar.previousClose == null) {
            if (this.activeBar) {
                this.previousClose = this.activeBar.close;
            }
            return;
        }
        if (this.barWindow.length === this.barWindowCapacity) {
            this.barWindow.shift();
        }
        this.barWindow.push(this.activeBar);
        this.previousClose = this.activeBar.close;
    }
    startNewBar(tick) {
        this.activeBar = {
            startNs: tick.timestampNs - (tick.timestampNs % this.barIntervalNs),
            open: tick.price,
            high: tick.price,
            low: tick.price,
            close: tick.price,
            previousClose: this.previousClose,
        };
    }
    processTick(tick) {
        this.tickCount += 1;
        this.lastPrice = tick.price;
        this.lastBid = (tick.bidPrice ?? 0) > 0 ? tick.bidPrice : this.lastBid;
        this.lastAsk = (tick.askPrice ?? 0) > 0 ? tick.askPrice : this.lastAsk;
        this.lastTradeSide = tick.side ?? 0;
        if (!this.hasEma) {
            this.ema = tick.price;
            this.hasEma = true;
        }
        else {
            this.ema = this.emaAlpha * tick.price + (1 - this.emaAlpha) * this.ema;
        }
        this.pushTickWindow(tick);
        if (!this.activeBar) {
            this.startNewBar(tick);
            return;
        }
        if (tick.timestampNs >= this.activeBar.startNs + this.barIntervalNs) {
            this.finalizeBar();
            this.startNewBar(tick);
            return;
        }
        this.activeBar.high = Math.max(this.activeBar.high, tick.price);
        this.activeBar.low = Math.min(this.activeBar.low, tick.price);
        this.activeBar.close = tick.price;
    }
    yangZhangVolatility() {
        if (this.barWindow.length < 2) {
            return 0;
        }
        let overnight = 0;
        let openToClose = 0;
        let rs = 0;
        for (const bar of this.barWindow) {
            if (bar.previousClose == null || bar.open <= 0 || bar.high <= 0 || bar.low <= 0 || bar.close <= 0) {
                continue;
            }
            const oc = Math.log(bar.open / bar.previousClose);
            const cc = Math.log(bar.close / bar.open);
            overnight += oc * oc;
            openToClose += cc * cc;
            rs +=
                Math.log(bar.high / bar.open) * Math.log(bar.high / bar.close) +
                    Math.log(bar.low / bar.open) * Math.log(bar.low / bar.close);
        }
        const n = this.barWindow.length;
        const k = 0.34 / (1.34 + (n + 1) / (n - 1));
        const variance = overnight / n + k * (openToClose / n) + (1 - k) * (rs / n);
        return Math.sqrt(Math.max(variance, 0));
    }
}
async function createWasmBridge() {
    const module = (await import("./engine_wasm.js"));
    const factory = module.default ?? module.createModule ?? module.createEngineModule;
    if (typeof factory !== "function") {
        throw new Error("engine_wasm.js found, but no Emscripten factory was available.");
    }
    const instance = await factory();
    const runtime = instance;
    const useCwrap = typeof runtime.cwrap === "function";
    const create = useCwrap
        ? runtime.cwrap("engine_create", "number", ["number", "number", "number", "number"])
        : (runtime._engine_create ?? (() => { throw new Error("Missing _engine_create export"); }));
    const destroy = useCwrap
        ? runtime.cwrap("engine_destroy", null, ["number"])
        : (runtime._engine_destroy ?? (() => { throw new Error("Missing _engine_destroy export"); }));
    const ingest = useCwrap
        ? runtime.cwrap("engine_ingest", "number", ["number", "number", "number", "number", "number", "number", "number"])
        : (runtime._engine_ingest ?? (() => { throw new Error("Missing _engine_ingest export"); }));
    const drain = useCwrap
        ? runtime.cwrap("engine_drain", "number", ["number"])
        : (runtime._engine_drain ?? (() => { throw new Error("Missing _engine_drain export"); }));
    const setEmaAlpha = useCwrap
        ? runtime.cwrap("engine_set_ema_alpha", null, ["number", "number"])
        : (runtime._engine_set_ema_alpha ?? (() => { throw new Error("Missing _engine_set_ema_alpha export"); }));
    const handle = create(2048, 32, useCwrap ? 1_000_000_000 : 1000000000n, 0.08);
    const metrics = {
        tickCount: useCwrap
            ? runtime.cwrap("engine_tick_count", "number", ["number"])
            : runtime._engine_tick_count,
        droppedTicks: useCwrap
            ? runtime.cwrap("engine_dropped_ticks", "number", ["number"])
            : runtime._engine_dropped_ticks,
        lastPrice: useCwrap
            ? runtime.cwrap("engine_last_price", "number", ["number"])
            : runtime._engine_last_price,
        ema: useCwrap
            ? runtime.cwrap("engine_ema", "number", ["number"])
            : runtime._engine_ema,
        rollingVwap: useCwrap
            ? runtime.cwrap("engine_rolling_vwap", "number", ["number"])
            : runtime._engine_rolling_vwap,
        rollingPriceSigma: useCwrap
            ? runtime.cwrap("engine_rolling_price_sigma", "number", ["number"])
            : runtime._engine_rolling_price_sigma,
        signedVolumeImbalance: useCwrap
            ? runtime.cwrap("engine_signed_volume_imbalance", "number", ["number"])
            : runtime._engine_signed_volume_imbalance,
        yangZhangVolatility: useCwrap
            ? runtime.cwrap("engine_yang_zhang_volatility", "number", ["number"])
            : runtime._engine_yang_zhang_volatility,
        lastBid: useCwrap
            ? runtime.cwrap("engine_last_bid", "number", ["number"])
            : runtime._engine_last_bid,
        lastAsk: useCwrap
            ? runtime.cwrap("engine_last_ask", "number", ["number"])
            : runtime._engine_last_ask,
        spreadBps: useCwrap
            ? runtime.cwrap("engine_spread_bps", "number", ["number"])
            : runtime._engine_spread_bps,
        microprice: useCwrap
            ? runtime.cwrap("engine_microprice", "number", ["number"])
            : runtime._engine_microprice,
        queueUtilization: useCwrap
            ? runtime.cwrap("engine_queue_utilization", "number", ["number"])
            : runtime._engine_queue_utilization,
        activeTickWindow: useCwrap
            ? runtime.cwrap("engine_active_tick_window", "number", ["number"])
            : runtime._engine_active_tick_window,
        activeBarWindow: useCwrap
            ? runtime.cwrap("engine_active_bar_window", "number", ["number"])
            : runtime._engine_active_bar_window,
        currentQueueDepth: useCwrap
            ? runtime.cwrap("engine_current_queue_depth", "number", ["number"])
            : runtime._engine_current_queue_depth,
        maxQueueDepthSeen: useCwrap
            ? runtime.cwrap("engine_max_queue_depth_seen", "number", ["number"])
            : runtime._engine_max_queue_depth_seen,
        lastDrainSize: useCwrap
            ? runtime.cwrap("engine_last_drain_size", "number", ["number"])
            : runtime._engine_last_drain_size,
        lastTradeSide: useCwrap
            ? runtime.cwrap("engine_last_trade_side", "number", ["number"])
            : runtime._engine_last_trade_side,
    };
    const simdBackend = useCwrap && typeof runtime.cwrap === "function"
        ? runtime.cwrap("engine_simd_backend", "string", [])
        : null;
    return {
        backendLabel() {
            return "C++ WASM bridge";
        },
        isWasm() {
            return true;
        },
        setEmaAlpha(alpha) {
            setEmaAlpha(handle, alpha);
        },
        ingestTick(tick) {
            const timestampArg = useCwrap ? tick.timestampNs : BigInt(Math.round(tick.timestampNs));
            return Boolean(ingest(handle, timestampArg, tick.price, tick.size, tick.bidPrice ?? 0, tick.askPrice ?? 0, tick.side ?? 0));
        },
        drain() {
            return drain(handle);
        },
        snapshot() {
            return {
                tickCount: numericValue(metrics.tickCount(handle)),
                droppedTicks: numericValue(metrics.droppedTicks(handle)),
                lastPrice: numericValue(metrics.lastPrice(handle)),
                ema: numericValue(metrics.ema(handle)),
                rollingVwap: numericValue(metrics.rollingVwap(handle)),
                rollingPriceSigma: numericValue(metrics.rollingPriceSigma(handle)),
                signedVolumeImbalance: numericValue(metrics.signedVolumeImbalance(handle)),
                yangZhangVolatility: numericValue(metrics.yangZhangVolatility(handle)),
                lastBid: numericValue(metrics.lastBid(handle)),
                lastAsk: numericValue(metrics.lastAsk(handle)),
                spreadBps: numericValue(metrics.spreadBps(handle)),
                microprice: numericValue(metrics.microprice(handle)),
                queueUtilization: numericValue(metrics.queueUtilization(handle)),
                activeTickWindow: numericValue(metrics.activeTickWindow(handle)),
                activeBarWindow: numericValue(metrics.activeBarWindow(handle)),
                currentQueueDepth: numericValue(metrics.currentQueueDepth(handle)),
                maxQueueDepthSeen: numericValue(metrics.maxQueueDepthSeen(handle)),
                lastDrainSize: numericValue(metrics.lastDrainSize(handle)),
                lastTradeSide: numericValue(metrics.lastTradeSide(handle)),
                simdBackend: simdBackend ? simdBackend() : "WASM active",
            };
        },
        dispose() {
            destroy(handle);
        },
    };
}
export async function createBridge() {
    try {
        return await createWasmBridge();
    }
    catch (error) {
        console.error("Falling back to TypeScript mirror bridge.", error);
        return new SimulatedBridge();
    }
}
