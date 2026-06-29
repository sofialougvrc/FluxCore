export interface Tick {
  timestampNs: number;
  price: number;
  size: number;
  bidPrice?: number;
  askPrice?: number;
  side?: number;
}

export interface Snapshot {
  tickCount: number;
  droppedTicks: number;
  lastPrice: number;
  ema: number;
  rollingVwap: number;
  rollingPriceSigma: number;
  signedVolumeImbalance: number;
  yangZhangVolatility: number;
  lastBid: number;
  lastAsk: number;
  spreadBps: number;
  microprice: number;
  queueUtilization: number;
  activeTickWindow: number;
  activeBarWindow: number;
  currentQueueDepth: number;
  maxQueueDepthSeen: number;
  lastDrainSize: number;
  lastTradeSide: number;
  simdBackend: string;
}

interface SimulatedBar {
  startNs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  previousClose: number | null;
}

export interface EngineBridge {
  backendLabel(): string;
  setEmaAlpha(alpha: number): void;
  ingestTick(tick: Tick): boolean;
  drain(): number;
  snapshot(): Snapshot;
  isWasm(): boolean;
  dispose?(): void;
}

type WasmFactoryResult = {
  cwrap?: (name: string, returnType: string | null, argTypes: string[]) => (...args: Array<number | string | bigint>) => unknown;
  _engine_create?: (...args: Array<number | bigint>) => number;
  _engine_destroy?: (...args: Array<number | bigint>) => void;
  _engine_ingest?: (...args: Array<number | bigint>) => number;
  _engine_drain?: (...args: Array<number | bigint>) => number;
  _engine_set_ema_alpha?: (...args: Array<number | bigint>) => void;
  _engine_tick_count?: (...args: Array<number | bigint>) => number;
  _engine_dropped_ticks?: (...args: Array<number | bigint>) => number;
  _engine_last_price?: (...args: Array<number | bigint>) => number;
  _engine_ema?: (...args: Array<number | bigint>) => number;
  _engine_rolling_vwap?: (...args: Array<number | bigint>) => number;
  _engine_rolling_price_sigma?: (...args: Array<number | bigint>) => number;
  _engine_signed_volume_imbalance?: (...args: Array<number | bigint>) => number;
  _engine_yang_zhang_volatility?: (...args: Array<number | bigint>) => number;
  _engine_last_bid?: (...args: Array<number | bigint>) => number;
  _engine_last_ask?: (...args: Array<number | bigint>) => number;
  _engine_spread_bps?: (...args: Array<number | bigint>) => number;
  _engine_microprice?: (...args: Array<number | bigint>) => number;
  _engine_queue_utilization?: (...args: Array<number | bigint>) => number;
  _engine_active_tick_window?: (...args: Array<number | bigint>) => number;
  _engine_active_bar_window?: (...args: Array<number | bigint>) => number;
  _engine_current_queue_depth?: (...args: Array<number | bigint>) => number;
  _engine_max_queue_depth_seen?: (...args: Array<number | bigint>) => number;
  _engine_last_drain_size?: (...args: Array<number | bigint>) => number;
  _engine_last_trade_side?: (...args: Array<number | bigint>) => number;
  _engine_simd_backend?: (...args: Array<number | bigint>) => number;
};

type NumberFunction = (...args: Array<number | string | bigint>) => number;
type VoidFunction = (...args: Array<number | string | bigint>) => void;
type StringFunction = (...args: Array<number | string | bigint>) => string;

function numericValue(value: number | bigint): number {
  return typeof value === "bigint" ? Number(value) : value;
}

class SimulatedBridge implements EngineBridge {
  private readonly queueCapacity: number;
  private readonly tickWindowCapacity: number;
  private readonly barWindowCapacity: number;
  private readonly barIntervalNs: number;
  private emaAlpha: number;
  private readonly queue: Tick[] = [];
  private readonly tickWindow: Tick[] = [];
  private readonly barWindow: SimulatedBar[] = [];
  private activeBar: SimulatedBar | null = null;
  private lastPrice = 0;
  private lastBid = 0;
  private lastAsk = 0;
  private lastTradeSide = 0;
  private tickCount = 0;
  private droppedTicks = 0;
  private ema = 0;
  private hasEma = false;
  private notional = 0;
  private volume = 0;
  private priceSum = 0;
  private priceSquareSum = 0;
  private buyVolume = 0;
  private sellVolume = 0;
  private previousClose: number | null = null;
  private maxQueueDepthSeen = 0;
  private lastDrainSize = 0;

  constructor(options: {
    queueCapacity?: number;
    tickWindowCapacity?: number;
    barWindowCapacity?: number;
    barIntervalNs?: number;
    emaAlpha?: number;
  } = {}) {
    this.queueCapacity = options.queueCapacity ?? 4096;
    this.tickWindowCapacity = options.tickWindowCapacity ?? 2048;
    this.barWindowCapacity = options.barWindowCapacity ?? 32;
    this.barIntervalNs = options.barIntervalNs ?? 1_000_000_000;
    this.emaAlpha = options.emaAlpha ?? 0.08;
  }

  backendLabel(): string {
    return "TypeScript mirror";
  }

  isWasm(): boolean {
    return false;
  }

  setEmaAlpha(alpha: number): void {
    this.emaAlpha = Math.max(0, Math.min(alpha, 1));
  }

  ingestTick(tick: Tick): boolean {
    if (this.queue.length >= this.queueCapacity) {
      this.droppedTicks += 1;
      return false;
    }
    this.queue.push(tick);
    this.maxQueueDepthSeen = Math.max(this.maxQueueDepthSeen, this.queue.length);
    return true;
  }

  drain(): number {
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

  snapshot(): Snapshot {
    const rollingVwap = this.volume === 0 ? 0 : this.notional / this.volume;
    const spreadBps =
      this.lastBid > 0 && this.lastAsk > 0 && this.lastPrice > 0
        ? ((this.lastAsk - this.lastBid) / this.lastPrice) * 10000
        : 0;
    const microprice = this.lastBid > 0 && this.lastAsk > 0 ? (this.lastBid + this.lastAsk) * 0.5 : this.lastPrice;
    const totalSignedVolume = this.buyVolume + this.sellVolume;
    const priceSigma =
      this.tickWindow.length < 2
        ? 0
        : Math.sqrt(
            Math.max(
              0,
              this.priceSquareSum / this.tickWindow.length - (this.priceSum / this.tickWindow.length) ** 2,
            ),
          );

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

  private pushTickWindow(tick: Tick): void {
    if (this.tickWindow.length === this.tickWindowCapacity) {
      const old = this.tickWindow.shift();
      if (old) {
        this.notional -= old.price * old.size;
        this.volume -= old.size;
        this.priceSum -= old.price;
        this.priceSquareSum -= old.price * old.price;
        if ((old.side ?? 0) > 0) {
          this.buyVolume -= old.size;
        } else if ((old.side ?? 0) < 0) {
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
    } else if ((tick.side ?? 0) < 0) {
      this.sellVolume += tick.size;
    }
  }

  private finalizeBar(): void {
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

  private startNewBar(tick: Tick): void {
    this.activeBar = {
      startNs: tick.timestampNs - (tick.timestampNs % this.barIntervalNs),
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      previousClose: this.previousClose,
    };
  }

  private processTick(tick: Tick): void {
    this.tickCount += 1;
    this.lastPrice = tick.price;
    this.lastBid = (tick.bidPrice ?? 0) > 0 ? (tick.bidPrice as number) : this.lastBid;
    this.lastAsk = (tick.askPrice ?? 0) > 0 ? (tick.askPrice as number) : this.lastAsk;
    this.lastTradeSide = tick.side ?? 0;

    if (!this.hasEma) {
      this.ema = tick.price;
      this.hasEma = true;
    } else {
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

  private yangZhangVolatility(): number {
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

interface WasmModuleShape {
  default?: () => Promise<WasmFactoryResult>;
  createModule?: () => Promise<WasmFactoryResult>;
  createEngineModule?: () => Promise<WasmFactoryResult>;
}

async function createWasmBridge(): Promise<EngineBridge> {
  const module = (await import("./engine_wasm.js")) as WasmModuleShape;
  const factory = module.default ?? module.createModule ?? module.createEngineModule;
  if (typeof factory !== "function") {
    throw new Error("engine_wasm.js found, but no Emscripten factory was available.");
  }

  const instance = await factory();
  const runtime = instance as WasmFactoryResult;
  const useCwrap = typeof runtime.cwrap === "function";
  const create = useCwrap
    ? (runtime.cwrap!("engine_create", "number", ["number", "number", "number", "number"]) as NumberFunction)
    : ((runtime._engine_create as NumberFunction | undefined) ?? (() => { throw new Error("Missing _engine_create export"); }));
  const destroy = useCwrap
    ? (runtime.cwrap!("engine_destroy", null, ["number"]) as VoidFunction)
    : ((runtime._engine_destroy as VoidFunction | undefined) ?? (() => { throw new Error("Missing _engine_destroy export"); }));
  const ingest = useCwrap
    ? (runtime.cwrap!("engine_ingest", "number", ["number", "number", "number", "number", "number", "number", "number"]) as NumberFunction)
    : ((runtime._engine_ingest as NumberFunction | undefined) ?? (() => { throw new Error("Missing _engine_ingest export"); }));
  const drain = useCwrap
    ? (runtime.cwrap!("engine_drain", "number", ["number"]) as NumberFunction)
    : ((runtime._engine_drain as NumberFunction | undefined) ?? (() => { throw new Error("Missing _engine_drain export"); }));
  const setEmaAlpha = useCwrap
    ? (runtime.cwrap!("engine_set_ema_alpha", null, ["number", "number"]) as VoidFunction)
    : ((runtime._engine_set_ema_alpha as VoidFunction | undefined) ?? (() => { throw new Error("Missing _engine_set_ema_alpha export"); }));
  const handle = create(2048, 32, useCwrap ? 1_000_000_000 : 1_000_000_000n, 0.08) as number;

  const metrics = {
    tickCount: useCwrap
      ? (runtime.cwrap!("engine_tick_count", "number", ["number"]) as NumberFunction)
      : (runtime._engine_tick_count as NumberFunction),
    droppedTicks: useCwrap
      ? (runtime.cwrap!("engine_dropped_ticks", "number", ["number"]) as NumberFunction)
      : (runtime._engine_dropped_ticks as NumberFunction),
    lastPrice: useCwrap
      ? (runtime.cwrap!("engine_last_price", "number", ["number"]) as NumberFunction)
      : (runtime._engine_last_price as NumberFunction),
    ema: useCwrap
      ? (runtime.cwrap!("engine_ema", "number", ["number"]) as NumberFunction)
      : (runtime._engine_ema as NumberFunction),
    rollingVwap: useCwrap
      ? (runtime.cwrap!("engine_rolling_vwap", "number", ["number"]) as NumberFunction)
      : (runtime._engine_rolling_vwap as NumberFunction),
    rollingPriceSigma: useCwrap
      ? (runtime.cwrap!("engine_rolling_price_sigma", "number", ["number"]) as NumberFunction)
      : (runtime._engine_rolling_price_sigma as NumberFunction),
    signedVolumeImbalance: useCwrap
      ? (runtime.cwrap!("engine_signed_volume_imbalance", "number", ["number"]) as NumberFunction)
      : (runtime._engine_signed_volume_imbalance as NumberFunction),
    yangZhangVolatility: useCwrap
      ? (runtime.cwrap!("engine_yang_zhang_volatility", "number", ["number"]) as NumberFunction)
      : (runtime._engine_yang_zhang_volatility as NumberFunction),
    lastBid: useCwrap
      ? (runtime.cwrap!("engine_last_bid", "number", ["number"]) as NumberFunction)
      : (runtime._engine_last_bid as NumberFunction),
    lastAsk: useCwrap
      ? (runtime.cwrap!("engine_last_ask", "number", ["number"]) as NumberFunction)
      : (runtime._engine_last_ask as NumberFunction),
    spreadBps: useCwrap
      ? (runtime.cwrap!("engine_spread_bps", "number", ["number"]) as NumberFunction)
      : (runtime._engine_spread_bps as NumberFunction),
    microprice: useCwrap
      ? (runtime.cwrap!("engine_microprice", "number", ["number"]) as NumberFunction)
      : (runtime._engine_microprice as NumberFunction),
    queueUtilization: useCwrap
      ? (runtime.cwrap!("engine_queue_utilization", "number", ["number"]) as NumberFunction)
      : (runtime._engine_queue_utilization as NumberFunction),
    activeTickWindow: useCwrap
      ? (runtime.cwrap!("engine_active_tick_window", "number", ["number"]) as NumberFunction)
      : (runtime._engine_active_tick_window as NumberFunction),
    activeBarWindow: useCwrap
      ? (runtime.cwrap!("engine_active_bar_window", "number", ["number"]) as NumberFunction)
      : (runtime._engine_active_bar_window as NumberFunction),
    currentQueueDepth: useCwrap
      ? (runtime.cwrap!("engine_current_queue_depth", "number", ["number"]) as NumberFunction)
      : (runtime._engine_current_queue_depth as NumberFunction),
    maxQueueDepthSeen: useCwrap
      ? (runtime.cwrap!("engine_max_queue_depth_seen", "number", ["number"]) as NumberFunction)
      : (runtime._engine_max_queue_depth_seen as NumberFunction),
    lastDrainSize: useCwrap
      ? (runtime.cwrap!("engine_last_drain_size", "number", ["number"]) as NumberFunction)
      : (runtime._engine_last_drain_size as NumberFunction),
    lastTradeSide: useCwrap
      ? (runtime.cwrap!("engine_last_trade_side", "number", ["number"]) as NumberFunction)
      : (runtime._engine_last_trade_side as NumberFunction),
  };
  const simdBackend = useCwrap && typeof runtime.cwrap === "function"
    ? (runtime.cwrap("engine_simd_backend", "string", []) as StringFunction)
    : null;

  return {
    backendLabel(): string {
      return "C++ WASM bridge";
    },
    isWasm(): boolean {
      return true;
    },
    setEmaAlpha(alpha: number): void {
      setEmaAlpha(handle, alpha);
    },
    ingestTick(tick: Tick): boolean {
      const timestampArg = useCwrap ? tick.timestampNs : BigInt(Math.round(tick.timestampNs));
      return Boolean(
        ingest(
          handle,
          timestampArg,
          tick.price,
          tick.size,
          tick.bidPrice ?? 0,
          tick.askPrice ?? 0,
          tick.side ?? 0,
        ),
      );
    },
    drain(): number {
      return drain(handle) as number;
    },
    snapshot(): Snapshot {
      return {
        tickCount: numericValue(metrics.tickCount(handle) as number | bigint),
        droppedTicks: numericValue(metrics.droppedTicks(handle) as number | bigint),
        lastPrice: numericValue(metrics.lastPrice(handle) as number | bigint),
        ema: numericValue(metrics.ema(handle) as number | bigint),
        rollingVwap: numericValue(metrics.rollingVwap(handle) as number | bigint),
        rollingPriceSigma: numericValue(metrics.rollingPriceSigma(handle) as number | bigint),
        signedVolumeImbalance: numericValue(metrics.signedVolumeImbalance(handle) as number | bigint),
        yangZhangVolatility: numericValue(metrics.yangZhangVolatility(handle) as number | bigint),
        lastBid: numericValue(metrics.lastBid(handle) as number | bigint),
        lastAsk: numericValue(metrics.lastAsk(handle) as number | bigint),
        spreadBps: numericValue(metrics.spreadBps(handle) as number | bigint),
        microprice: numericValue(metrics.microprice(handle) as number | bigint),
        queueUtilization: numericValue(metrics.queueUtilization(handle) as number | bigint),
        activeTickWindow: numericValue(metrics.activeTickWindow(handle) as number | bigint),
        activeBarWindow: numericValue(metrics.activeBarWindow(handle) as number | bigint),
        currentQueueDepth: numericValue(metrics.currentQueueDepth(handle) as number | bigint),
        maxQueueDepthSeen: numericValue(metrics.maxQueueDepthSeen(handle) as number | bigint),
        lastDrainSize: numericValue(metrics.lastDrainSize(handle) as number | bigint),
        lastTradeSide: numericValue(metrics.lastTradeSide(handle) as number | bigint),
        simdBackend: simdBackend ? simdBackend() : "WASM active",
      };
    },
    dispose(): void {
      destroy(handle);
    },
  };
}

export async function createBridge(): Promise<EngineBridge> {
  try {
    return await createWasmBridge();
  } catch (error) {
    console.error("Falling back to TypeScript mirror bridge.", error);
    return new SimulatedBridge();
  }
}
