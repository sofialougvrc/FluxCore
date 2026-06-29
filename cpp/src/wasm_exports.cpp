#include "../include/engine.hpp"

#include <cstdint>
#include <new>

extern "C" {

struct EngineHandle {
  lsae::StreamingAnalyticsEngine<> engine;

  EngineHandle(std::size_t tick_window_capacity,
               std::size_t bar_window_capacity,
               std::uint64_t bar_interval_ns,
               double ema_alpha)
      : engine(tick_window_capacity, bar_window_capacity, bar_interval_ns, ema_alpha) {}
};

struct SnapshotC {
  std::uint64_t tick_count;
  std::uint64_t dropped_ticks;
  double last_price;
  double ema;
  double rolling_vwap;
  double rolling_price_sigma;
  double signed_volume_imbalance;
  double yang_zhang_volatility;
  double last_bid;
  double last_ask;
  double spread_bps;
  double microprice;
  double queue_utilization;
  std::uint32_t active_tick_window;
  std::uint32_t active_bar_window;
  std::uint32_t current_queue_depth;
  std::uint32_t max_queue_depth_seen;
  std::uint32_t last_drain_size;
  std::int32_t last_trade_side;
};

EngineHandle* engine_create(std::size_t tick_window_capacity,
                            std::size_t bar_window_capacity,
                            std::uint64_t bar_interval_ns,
                            double ema_alpha) {
  return new (std::nothrow)
      EngineHandle(tick_window_capacity, bar_window_capacity, bar_interval_ns, ema_alpha);
}

void engine_destroy(EngineHandle* handle) {
  delete handle;
}

std::uint32_t engine_ingest(EngineHandle* handle,
                            std::uint64_t timestamp_ns,
                            double price,
                            double size,
                            double bid_price,
                            double ask_price,
                            std::int32_t side) {
  if (handle == nullptr) {
    return 0;
  }
  return handle->engine.ingest(lsae::Tick{
      timestamp_ns,
      price,
      size,
      bid_price,
      ask_price,
      static_cast<std::int8_t>(side),
  }) ? 1U : 0U;
}

std::uint32_t engine_drain(EngineHandle* handle) {
  if (handle == nullptr) {
    return 0;
  }
  return static_cast<std::uint32_t>(handle->engine.drain());
}

void engine_set_ema_alpha(EngineHandle* handle, double alpha) {
  if (handle == nullptr) {
    return;
  }
  handle->engine.set_ema_alpha(alpha);
}

std::uint64_t engine_tick_count(EngineHandle* handle) {
  return handle == nullptr ? 0ULL : handle->engine.snapshot().tick_count;
}

std::uint64_t engine_dropped_ticks(EngineHandle* handle) {
  return handle == nullptr ? 0ULL : handle->engine.snapshot().dropped_ticks;
}

double engine_last_price(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().last_price;
}

double engine_ema(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().ema;
}

double engine_rolling_vwap(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().rolling_vwap;
}

double engine_yang_zhang_volatility(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().yang_zhang_volatility;
}

double engine_rolling_price_sigma(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().rolling_price_sigma;
}

double engine_signed_volume_imbalance(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().signed_volume_imbalance;
}

double engine_last_bid(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().last_bid;
}

double engine_last_ask(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().last_ask;
}

double engine_spread_bps(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().spread_bps;
}

double engine_microprice(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().microprice;
}

double engine_queue_utilization(EngineHandle* handle) {
  return handle == nullptr ? 0.0 : handle->engine.snapshot().queue_utilization;
}

std::uint32_t engine_active_tick_window(EngineHandle* handle) {
  return handle == nullptr ? 0U : static_cast<std::uint32_t>(handle->engine.snapshot().active_tick_window);
}

std::uint32_t engine_active_bar_window(EngineHandle* handle) {
  return handle == nullptr ? 0U : static_cast<std::uint32_t>(handle->engine.snapshot().active_bar_window);
}

std::uint32_t engine_current_queue_depth(EngineHandle* handle) {
  return handle == nullptr ? 0U : static_cast<std::uint32_t>(handle->engine.snapshot().current_queue_depth);
}

std::uint32_t engine_max_queue_depth_seen(EngineHandle* handle) {
  return handle == nullptr ? 0U : static_cast<std::uint32_t>(handle->engine.snapshot().max_queue_depth_seen);
}

std::uint32_t engine_last_drain_size(EngineHandle* handle) {
  return handle == nullptr ? 0U : static_cast<std::uint32_t>(handle->engine.snapshot().last_drain_size);
}

std::int32_t engine_last_trade_side(EngineHandle* handle) {
  return handle == nullptr ? 0 : static_cast<std::int32_t>(handle->engine.snapshot().last_trade_side);
}

void engine_write_snapshot(EngineHandle* handle, SnapshotC* out) {
  if (handle == nullptr || out == nullptr) {
    return;
  }
  const auto snapshot = handle->engine.snapshot();
  *out = SnapshotC{
      snapshot.tick_count,
      snapshot.dropped_ticks,
      snapshot.last_price,
      snapshot.ema,
      snapshot.rolling_vwap,
      snapshot.rolling_price_sigma,
      snapshot.signed_volume_imbalance,
      snapshot.yang_zhang_volatility,
      snapshot.last_bid,
      snapshot.last_ask,
      snapshot.spread_bps,
      snapshot.microprice,
      snapshot.queue_utilization,
      static_cast<std::uint32_t>(snapshot.active_tick_window),
      static_cast<std::uint32_t>(snapshot.active_bar_window),
      static_cast<std::uint32_t>(snapshot.current_queue_depth),
      static_cast<std::uint32_t>(snapshot.max_queue_depth_seen),
      static_cast<std::uint32_t>(snapshot.last_drain_size),
      static_cast<std::int32_t>(snapshot.last_trade_side),
  };
}

const char* engine_simd_backend() {
  return lsae::simd_backend_name();
}

}  // extern "C"
