#include "../include/engine.hpp"

#include <cassert>
#include <cmath>
#include <iostream>

namespace {

void test_spsc_wraparound() {
  lsae::SPSCRingBuffer<int, 8> queue;
  for (int i = 0; i < 7; ++i) {
    assert(queue.push(i));
  }
  assert(!queue.push(99));

  int out = -1;
  for (int i = 0; i < 3; ++i) {
    assert(queue.pop(out));
    assert(out == i);
  }

  for (int i = 7; i < 10; ++i) {
    assert(queue.push(i));
  }

  int expected[] = {3, 4, 5, 6, 7, 8, 9};
  for (int value : expected) {
    assert(queue.pop(out));
    assert(out == value);
  }
}

void test_engine_analytics() {
  lsae::StreamingAnalyticsEngine<> engine(8, 8, 1'000'000'000ULL, 0.2);

  const lsae::Tick ticks[] = {
      {1'000'000ULL, 100.0, 10.0, 99.99, 100.01, 1},
      {26'000'000ULL, 101.0, 12.0, 100.99, 101.01, 1},
      {51'000'000ULL, 102.0, 14.0, 101.99, 102.01, -1},
      {1'030'000'000ULL, 101.5, 11.0, 101.49, 101.51, -1},
      {1'055'000'000ULL, 100.5, 9.0, 100.49, 100.51, -1},
      {2'030'000'000ULL, 100.9, 8.0, 100.89, 100.91, 1},
      {2'055'000'000ULL, 101.2, 13.0, 101.19, 101.21, 1},
  };

  for (const auto& tick : ticks) {
    const bool ok = engine.ingest(tick);
    assert(ok);
  }

  const auto drained = engine.drain();
  assert(drained == 7);

  const auto snapshot = engine.snapshot();
  assert(snapshot.tick_count == 7);
  assert(snapshot.dropped_ticks == 0);
  assert(snapshot.active_tick_window == 7);
  assert(snapshot.active_bar_window >= 1);
  assert(snapshot.last_bid > 0.0);
  assert(snapshot.last_ask > snapshot.last_bid);
  assert(snapshot.spread_bps > 0.0);
  assert(snapshot.rolling_vwap > 0.0);
  assert(snapshot.rolling_price_sigma > 0.0);
  assert(snapshot.signed_volume_imbalance > 0.0);
  assert(snapshot.max_queue_depth_seen >= 1);
  assert(snapshot.last_drain_size == 7);
  assert(snapshot.last_trade_side == 1);
  assert(std::fabs(snapshot.microprice - 101.2) < 0.1);
}

}  // namespace

int main() {
  test_spsc_wraparound();
  test_engine_analytics();
  std::cout << "engine_tests: ok\n";
  return 0;
}
