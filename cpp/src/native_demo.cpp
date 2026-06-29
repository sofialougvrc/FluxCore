#include "../include/engine.hpp"

#include <chrono>
#include <iomanip>
#include <iostream>
#include <random>
#include <sstream>
#include <string>

namespace {

std::string snapshot_to_json(const lsae::Snapshot& snapshot, double simd_vwap) {
  std::ostringstream out;
  out << std::fixed << std::setprecision(8);
  out << "{";
  out << "\"tickCount\":" << snapshot.tick_count << ",";
  out << "\"droppedTicks\":" << snapshot.dropped_ticks << ",";
  out << "\"lastPrice\":" << snapshot.last_price << ",";
  out << "\"ema\":" << snapshot.ema << ",";
  out << "\"rollingVwap\":" << snapshot.rolling_vwap << ",";
  out << "\"rollingPriceSigma\":" << snapshot.rolling_price_sigma << ",";
  out << "\"signedVolumeImbalance\":" << snapshot.signed_volume_imbalance << ",";
  out << "\"simdRecomputedVwap\":" << simd_vwap << ",";
  out << "\"yangZhangVolatility\":" << snapshot.yang_zhang_volatility << ",";
  out << "\"lastBid\":" << snapshot.last_bid << ",";
  out << "\"lastAsk\":" << snapshot.last_ask << ",";
  out << "\"spreadBps\":" << snapshot.spread_bps << ",";
  out << "\"microprice\":" << snapshot.microprice << ",";
  out << "\"queueUtilization\":" << snapshot.queue_utilization << ",";
  out << "\"activeTickWindow\":" << snapshot.active_tick_window << ",";
  out << "\"activeBarWindow\":" << snapshot.active_bar_window << ",";
  out << "\"currentQueueDepth\":" << snapshot.current_queue_depth << ",";
  out << "\"maxQueueDepthSeen\":" << snapshot.max_queue_depth_seen << ",";
  out << "\"lastDrainSize\":" << snapshot.last_drain_size << ",";
  out << "\"lastTradeSide\":" << static_cast<int>(snapshot.last_trade_side) << ",";
  out << "\"simdBackend\":\"" << snapshot.simd_backend << "\"";
  out << "}";
  return out.str();
}

}  // namespace

int main(int argc, char** argv) {
  const std::size_t total_ticks = argc > 1 ? static_cast<std::size_t>(std::stoull(argv[1])) : 200000;
  const std::size_t tick_window = argc > 2 ? static_cast<std::size_t>(std::stoull(argv[2])) : 4096;
  const std::size_t bar_window = argc > 3 ? static_cast<std::size_t>(std::stoull(argv[3])) : 64;

  lsae::StreamingAnalyticsEngine<> engine(
      tick_window,
      bar_window,
      1'000'000'000ULL,
      0.08);

  std::mt19937_64 rng(42);
  std::normal_distribution<double> shock(0.0, 0.18);
  std::uniform_real_distribution<double> size_dist(10.0, 400.0);

  double price = 100.0;
  std::uint64_t now = 1'710'000'000'000'000'000ULL;
  const auto started = std::chrono::steady_clock::now();

  for (std::size_t i = 0; i < total_ticks; ++i) {
    price = std::max(1.0, price + shock(rng));
    const lsae::Tick tick{
        now,
        price,
        size_dist(rng),
        price - 0.01,
        price + 0.01,
        shock(rng) >= 0.0 ? static_cast<std::int8_t>(1) : static_cast<std::int8_t>(-1),
    };
    engine.ingest(tick);
    if ((i & 127U) == 127U) {
      engine.drain();
    }
    now += 25'000'000ULL;
  }

  engine.drain();
  const auto ended = std::chrono::steady_clock::now();
  const auto snapshot = engine.snapshot();
  const auto elapsed_ns =
      std::chrono::duration_cast<std::chrono::nanoseconds>(ended - started).count();
  const double throughput = elapsed_ns == 0 ? 0.0 : static_cast<double>(total_ticks) * 1e9 / static_cast<double>(elapsed_ns);

  std::cout << snapshot_to_json(snapshot, snapshot.rolling_vwap) << "\n";
  std::cout << "{"
            << "\"elapsedNs\":" << elapsed_ns << ","
            << "\"throughputTicksPerSecond\":" << std::fixed << std::setprecision(2) << throughput
            << "}\n";
  return 0;
}
