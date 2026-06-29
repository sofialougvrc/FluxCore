#pragma once

#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <vector>

namespace lsae {

constexpr std::size_t kCacheLineSize = 64;

struct Tick {
  std::uint64_t timestamp_ns;
  double price;
  double size;
  double bid_price;
  double ask_price;
  std::int8_t side;
};

struct Bar {
  std::uint64_t start_ns;
  double open;
  double high;
  double low;
  double close;
  bool has_previous_close;
  double previous_close;
};

struct Snapshot {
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
  std::size_t active_tick_window;
  std::size_t active_bar_window;
  std::size_t current_queue_depth;
  std::size_t max_queue_depth_seen;
  std::size_t last_drain_size;
  std::int8_t last_trade_side;
  std::string simd_backend;
};

template <typename T, std::size_t Capacity>
class SPSCRingBuffer {
  static_assert(Capacity > 1, "Capacity must be greater than 1.");

 public:
  SPSCRingBuffer() = default;
  SPSCRingBuffer(const SPSCRingBuffer&) = delete;
  SPSCRingBuffer& operator=(const SPSCRingBuffer&) = delete;

  bool push(const T& value) noexcept {
    const auto head = head_.value.load(std::memory_order_relaxed);
    const auto next = increment(head);
    if (next == tail_.value.load(std::memory_order_acquire)) {
      return false;
    }
    slots_[head] = value;
    head_.value.store(next, std::memory_order_release);
    return true;
  }

  bool pop(T& out) noexcept {
    const auto tail = tail_.value.load(std::memory_order_relaxed);
    if (tail == head_.value.load(std::memory_order_acquire)) {
      return false;
    }
    out = slots_[tail];
    tail_.value.store(increment(tail), std::memory_order_release);
    return true;
  }

  std::size_t size() const noexcept {
    const auto head = head_.value.load(std::memory_order_acquire);
    const auto tail = tail_.value.load(std::memory_order_acquire);
    return head >= tail ? head - tail : Capacity - (tail - head);
  }

  constexpr std::size_t capacity() const noexcept { return Capacity - 1; }

 private:
  struct alignas(kCacheLineSize) PaddedIndex {
    std::atomic<std::size_t> value{0};
  };

  static constexpr std::size_t increment(std::size_t index) noexcept {
    return (index + 1) % Capacity;
  }

  std::array<T, Capacity> slots_{};
  PaddedIndex head_{};
  PaddedIndex tail_{};
};

template <typename T, std::size_t Capacity>
class FixedRingWindow {
 public:
  FixedRingWindow() = default;

  void push(const T& value) noexcept {
    if (size_ < Capacity) {
      data_[size_] = value;
      ++size_;
      return;
    }

    data_[head_] = value;
    head_ = (head_ + 1) % Capacity;
  }

  std::optional<T> oldest() const noexcept {
    if (size_ < Capacity) {
      return std::nullopt;
    }
    return data_[head_];
  }

  const T& at(std::size_t index) const noexcept {
    if (size_ < Capacity) {
      return data_[index];
    }
    return data_[(head_ + index) % Capacity];
  }

  T& at(std::size_t index) noexcept {
    if (size_ < Capacity) {
      return data_[index];
    }
    return data_[(head_ + index) % Capacity];
  }

  std::size_t size() const noexcept { return size_; }
  constexpr std::size_t capacity() const noexcept { return Capacity; }

 private:
  std::array<T, Capacity> data_{};
  std::size_t head_{0};
  std::size_t size_{0};
};

class SlidingTickWindow {
 public:
  explicit SlidingTickWindow(std::size_t capacity);

  void reset() noexcept;
  void push(const Tick& tick) noexcept;
  std::size_t size() const noexcept { return size_; }
  std::size_t capacity() const noexcept { return capacity_; }
  double vwap() const noexcept;
  double price_sigma() const noexcept;
  double signed_volume_imbalance() const noexcept;
  double last_price() const noexcept { return size_ == 0 ? 0.0 : data_[last_index()].price; }
  double simd_vwap() const noexcept;

 private:
  std::size_t index(std::size_t logical) const noexcept;
  std::size_t last_index() const noexcept;

  std::vector<Tick> data_;
  std::size_t capacity_;
  std::size_t head_{0};
  std::size_t size_{0};
  double rolling_notional_{0.0};
  double rolling_volume_{0.0};
  double rolling_price_sum_{0.0};
  double rolling_price_square_sum_{0.0};
  double rolling_buy_volume_{0.0};
  double rolling_sell_volume_{0.0};
};

class YangZhangWindow {
 public:
  explicit YangZhangWindow(std::size_t capacity);

  void reset() noexcept;
  void push(const Bar& bar) noexcept;
  std::size_t size() const noexcept { return size_; }
  std::size_t capacity() const noexcept { return capacity_; }
  double volatility() const noexcept;

 private:
  struct Terms {
    double overnight;
    double open_to_close;
    double rs;
  };

  std::vector<Terms> data_;
  std::size_t capacity_;
  std::size_t head_{0};
  std::size_t size_{0};
  double overnight_sum_{0.0};
  double open_to_close_sum_{0.0};
  double rs_sum_{0.0};
};

template <std::size_t QueueCapacity = 1 << 14>
class StreamingAnalyticsEngine {
 public:
  StreamingAnalyticsEngine(std::size_t tick_window_capacity,
                           std::size_t bar_window_capacity,
                           std::uint64_t bar_interval_ns,
                           double ema_alpha) noexcept;

  bool ingest(const Tick& tick) noexcept;
  std::size_t drain() noexcept;
  Snapshot snapshot() const noexcept;
  void set_ema_alpha(double alpha) noexcept;
  constexpr std::size_t queue_capacity() const noexcept { return queue_.capacity(); }

 private:
  void process_tick(const Tick& tick) noexcept;
  void finalize_active_bar() noexcept;
  void start_new_bar(const Tick& tick) noexcept;
  void update_bar(const Tick& tick) noexcept;

  SPSCRingBuffer<Tick, QueueCapacity> queue_{};
  SlidingTickWindow tick_window_;
  YangZhangWindow yz_window_;
  std::uint64_t bar_interval_ns_;
  double ema_alpha_;
  bool has_ema_{false};
  double ema_{0.0};
  std::uint64_t tick_count_{0};
  std::uint64_t dropped_ticks_{0};
  double last_price_{0.0};
  double last_bid_{0.0};
  double last_ask_{0.0};
  std::size_t max_queue_depth_seen_{0};
  std::size_t last_drain_size_{0};
  std::int8_t last_trade_side_{0};
  bool active_bar_initialized_{false};
  Bar active_bar_{};
  std::optional<double> previous_bar_close_{};
};

const char* simd_backend_name() noexcept;

double sum_product_scalar(const Tick* ticks, std::size_t count, double& total_volume) noexcept;
double sum_product_simd(const Tick* ticks, std::size_t count, double& total_volume) noexcept;

extern template class StreamingAnalyticsEngine<>;

}  // namespace lsae
