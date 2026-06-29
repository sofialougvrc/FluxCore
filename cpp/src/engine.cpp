#include "../include/engine.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>

#if defined(__ARM_NEON)
#include <arm_neon.h>
#elif defined(__AVX2__)
#include <immintrin.h>
#endif

namespace lsae {

namespace {

double safe_log_ratio(double lhs, double rhs) noexcept {
  if (lhs <= 0.0 || rhs <= 0.0) {
    return 0.0;
  }
  return std::log(lhs / rhs);
}

}  // namespace

SlidingTickWindow::SlidingTickWindow(std::size_t capacity)
    : data_(capacity), capacity_(capacity) {}

void SlidingTickWindow::reset() noexcept {
  head_ = 0;
  size_ = 0;
  rolling_notional_ = 0.0;
  rolling_volume_ = 0.0;
  rolling_price_sum_ = 0.0;
  rolling_price_square_sum_ = 0.0;
  rolling_buy_volume_ = 0.0;
  rolling_sell_volume_ = 0.0;
}

std::size_t SlidingTickWindow::index(std::size_t logical) const noexcept {
  return size_ < capacity_ ? logical : (head_ + logical) % capacity_;
}

std::size_t SlidingTickWindow::last_index() const noexcept {
  return index(size_ - 1);
}

void SlidingTickWindow::push(const Tick& tick) noexcept {
  if (capacity_ == 0) {
    return;
  }

  if (size_ < capacity_) {
    data_[size_] = tick;
    ++size_;
  } else {
    const Tick& old = data_[head_];
    rolling_notional_ -= old.price * old.size;
    rolling_volume_ -= old.size;
    rolling_price_sum_ -= old.price;
    rolling_price_square_sum_ -= old.price * old.price;
    if (old.side > 0) {
      rolling_buy_volume_ -= old.size;
    } else if (old.side < 0) {
      rolling_sell_volume_ -= old.size;
    }
    data_[head_] = tick;
    head_ = (head_ + 1) % capacity_;
  }

  rolling_notional_ += tick.price * tick.size;
  rolling_volume_ += tick.size;
  rolling_price_sum_ += tick.price;
  rolling_price_square_sum_ += tick.price * tick.price;
  if (tick.side > 0) {
    rolling_buy_volume_ += tick.size;
  } else if (tick.side < 0) {
    rolling_sell_volume_ += tick.size;
  }
}

double SlidingTickWindow::vwap() const noexcept {
  return rolling_volume_ <= std::numeric_limits<double>::epsilon()
             ? 0.0
             : rolling_notional_ / rolling_volume_;
}

double SlidingTickWindow::price_sigma() const noexcept {
  if (size_ < 2) {
    return 0.0;
  }
  const double n = static_cast<double>(size_);
  const double mean = rolling_price_sum_ / n;
  const double variance = std::max(0.0, (rolling_price_square_sum_ / n) - (mean * mean));
  return std::sqrt(variance);
}

double SlidingTickWindow::signed_volume_imbalance() const noexcept {
  const double total = rolling_buy_volume_ + rolling_sell_volume_;
  if (total <= std::numeric_limits<double>::epsilon()) {
    return 0.0;
  }
  return (rolling_buy_volume_ - rolling_sell_volume_) / total;
}

double SlidingTickWindow::simd_vwap() const noexcept {
  if (size_ == 0) {
    return 0.0;
  }

  std::vector<Tick> contiguous(size_);
  for (std::size_t i = 0; i < size_; ++i) {
    contiguous[i] = data_[index(i)];
  }

  double volume = 0.0;
  const double notional = sum_product_simd(contiguous.data(), contiguous.size(), volume);
  return volume <= std::numeric_limits<double>::epsilon() ? 0.0 : notional / volume;
}

YangZhangWindow::YangZhangWindow(std::size_t capacity)
    : data_(capacity), capacity_(capacity) {}

void YangZhangWindow::reset() noexcept {
  head_ = 0;
  size_ = 0;
  overnight_sum_ = 0.0;
  open_to_close_sum_ = 0.0;
  rs_sum_ = 0.0;
}

void YangZhangWindow::push(const Bar& bar) noexcept {
  if (!bar.has_previous_close || bar.open <= 0.0 || bar.high <= 0.0 ||
      bar.low <= 0.0 || bar.close <= 0.0 || capacity_ == 0) {
    return;
  }

  const double overnight = std::pow(safe_log_ratio(bar.open, bar.previous_close), 2.0);
  const double open_to_close = std::pow(safe_log_ratio(bar.close, bar.open), 2.0);
  const double rs =
      safe_log_ratio(bar.high, bar.open) * safe_log_ratio(bar.high, bar.close) +
      safe_log_ratio(bar.low, bar.open) * safe_log_ratio(bar.low, bar.close);
  const Terms next{overnight, open_to_close, rs};

  if (size_ < capacity_) {
    data_[size_] = next;
    ++size_;
  } else {
    const Terms& old = data_[head_];
    overnight_sum_ -= old.overnight;
    open_to_close_sum_ -= old.open_to_close;
    rs_sum_ -= old.rs;
    data_[head_] = next;
    head_ = (head_ + 1) % capacity_;
  }

  overnight_sum_ += overnight;
  open_to_close_sum_ += open_to_close;
  rs_sum_ += rs;
}

double YangZhangWindow::volatility() const noexcept {
  if (size_ < 2) {
    return 0.0;
  }

  const double n = static_cast<double>(size_);
  const double overnight_mean = overnight_sum_ / n;
  const double open_to_close_mean = open_to_close_sum_ / n;
  const double rs_mean = rs_sum_ / n;
  const double k = 0.34 / (1.34 + ((n + 1.0) / (n - 1.0)));
  const double variance = overnight_mean + k * open_to_close_mean + (1.0 - k) * rs_mean;
  return variance <= 0.0 ? 0.0 : std::sqrt(variance);
}

template <std::size_t QueueCapacity>
StreamingAnalyticsEngine<QueueCapacity>::StreamingAnalyticsEngine(
    std::size_t tick_window_capacity,
    std::size_t bar_window_capacity,
    std::uint64_t bar_interval_ns,
    double ema_alpha) noexcept
    : tick_window_(tick_window_capacity),
      yz_window_(bar_window_capacity),
      bar_interval_ns_(bar_interval_ns),
      ema_alpha_(ema_alpha) {}

template <std::size_t QueueCapacity>
bool StreamingAnalyticsEngine<QueueCapacity>::ingest(const Tick& tick) noexcept {
  if (!queue_.push(tick)) {
    ++dropped_ticks_;
    return false;
  }
  max_queue_depth_seen_ = std::max(max_queue_depth_seen_, queue_.size());
  return true;
}

template <std::size_t QueueCapacity>
std::size_t StreamingAnalyticsEngine<QueueCapacity>::drain() noexcept {
  Tick tick{};
  std::size_t drained = 0;
  while (queue_.pop(tick)) {
    process_tick(tick);
    ++drained;
  }
  last_drain_size_ = drained;
  return drained;
}

template <std::size_t QueueCapacity>
Snapshot StreamingAnalyticsEngine<QueueCapacity>::snapshot() const noexcept {
  Snapshot out{};
  out.tick_count = tick_count_;
  out.dropped_ticks = dropped_ticks_;
  out.last_price = last_price_;
  out.ema = ema_;
  out.rolling_vwap = tick_window_.vwap();
  out.rolling_price_sigma = tick_window_.price_sigma();
  out.signed_volume_imbalance = tick_window_.signed_volume_imbalance();
  out.yang_zhang_volatility = yz_window_.volatility();
  out.last_bid = last_bid_;
  out.last_ask = last_ask_;
  out.spread_bps =
      (last_bid_ > 0.0 && last_ask_ > 0.0 && last_price_ > std::numeric_limits<double>::epsilon())
          ? ((last_ask_ - last_bid_) / last_price_) * 10000.0
          : 0.0;
  out.microprice =
      (last_bid_ > 0.0 && last_ask_ > 0.0) ? (last_bid_ + last_ask_) * 0.5 : last_price_;
  out.queue_utilization =
      static_cast<double>(queue_.size()) / static_cast<double>(queue_.capacity());
  out.active_tick_window = tick_window_.size();
  out.active_bar_window = yz_window_.size();
  out.current_queue_depth = queue_.size();
  out.max_queue_depth_seen = max_queue_depth_seen_;
  out.last_drain_size = last_drain_size_;
  out.last_trade_side = last_trade_side_;
  out.simd_backend = simd_backend_name();
  return out;
}

template <std::size_t QueueCapacity>
void StreamingAnalyticsEngine<QueueCapacity>::set_ema_alpha(double alpha) noexcept {
  if (alpha < 0.0) {
    ema_alpha_ = 0.0;
    return;
  }
  if (alpha > 1.0) {
    ema_alpha_ = 1.0;
    return;
  }
  ema_alpha_ = alpha;
}

template <std::size_t QueueCapacity>
void StreamingAnalyticsEngine<QueueCapacity>::process_tick(const Tick& tick) noexcept {
  ++tick_count_;
  last_price_ = tick.price;
  last_trade_side_ = tick.side;
  if (tick.bid_price > 0.0) {
    last_bid_ = tick.bid_price;
  }
  if (tick.ask_price > 0.0) {
    last_ask_ = tick.ask_price;
  }
  if (!has_ema_) {
    ema_ = tick.price;
    has_ema_ = true;
  } else {
    ema_ = ema_alpha_ * tick.price + (1.0 - ema_alpha_) * ema_;
  }

  tick_window_.push(tick);

  if (!active_bar_initialized_) {
    start_new_bar(tick);
    return;
  }

  if (tick.timestamp_ns >= active_bar_.start_ns + bar_interval_ns_) {
    finalize_active_bar();
    start_new_bar(tick);
    return;
  }

  update_bar(tick);
}

template <std::size_t QueueCapacity>
void StreamingAnalyticsEngine<QueueCapacity>::finalize_active_bar() noexcept {
  yz_window_.push(active_bar_);
  previous_bar_close_ = active_bar_.close;
}

template <std::size_t QueueCapacity>
void StreamingAnalyticsEngine<QueueCapacity>::start_new_bar(const Tick& tick) noexcept {
  active_bar_initialized_ = true;
  active_bar_.start_ns = tick.timestamp_ns - (tick.timestamp_ns % bar_interval_ns_);
  active_bar_.open = tick.price;
  active_bar_.high = tick.price;
  active_bar_.low = tick.price;
  active_bar_.close = tick.price;
  active_bar_.has_previous_close = previous_bar_close_.has_value();
  active_bar_.previous_close = previous_bar_close_.value_or(tick.price);
}

template <std::size_t QueueCapacity>
void StreamingAnalyticsEngine<QueueCapacity>::update_bar(const Tick& tick) noexcept {
  active_bar_.high = std::max(active_bar_.high, tick.price);
  active_bar_.low = std::min(active_bar_.low, tick.price);
  active_bar_.close = tick.price;
}

const char* simd_backend_name() noexcept {
#if defined(__ARM_NEON)
  return "NEON";
#elif defined(__AVX2__)
  return "AVX2";
#else
  return "scalar";
#endif
}

double sum_product_scalar(const Tick* ticks, std::size_t count, double& total_volume) noexcept {
  double notional = 0.0;
  total_volume = 0.0;
  for (std::size_t i = 0; i < count; ++i) {
    notional += ticks[i].price * ticks[i].size;
    total_volume += ticks[i].size;
  }
  return notional;
}

double sum_product_simd(const Tick* ticks, std::size_t count, double& total_volume) noexcept {
#if defined(__ARM_NEON)
  float64x2_t notional = vdupq_n_f64(0.0);
  float64x2_t volume = vdupq_n_f64(0.0);
  std::size_t i = 0;
  for (; i + 1 < count; i += 2) {
    const double prices[2] = {ticks[i].price, ticks[i + 1].price};
    const double sizes[2] = {ticks[i].size, ticks[i + 1].size};
    notional = vfmaq_f64(notional, vld1q_f64(prices), vld1q_f64(sizes));
    volume = vaddq_f64(volume, vld1q_f64(sizes));
  }
  double notional_sum = vgetq_lane_f64(notional, 0) + vgetq_lane_f64(notional, 1);
  total_volume = vgetq_lane_f64(volume, 0) + vgetq_lane_f64(volume, 1);
  for (; i < count; ++i) {
    notional_sum += ticks[i].price * ticks[i].size;
    total_volume += ticks[i].size;
  }
  return notional_sum;
#elif defined(__AVX2__)
  __m256d notional = _mm256_setzero_pd();
  __m256d volume = _mm256_setzero_pd();
  std::size_t i = 0;
  alignas(32) double prices[4];
  alignas(32) double sizes[4];
  for (; i + 3 < count; i += 4) {
    for (std::size_t lane = 0; lane < 4; ++lane) {
      prices[lane] = ticks[i + lane].price;
      sizes[lane] = ticks[i + lane].size;
    }
    const __m256d price_vec = _mm256_load_pd(prices);
    const __m256d size_vec = _mm256_load_pd(sizes);
    notional = _mm256_add_pd(notional, _mm256_mul_pd(price_vec, size_vec));
    volume = _mm256_add_pd(volume, size_vec);
  }
  alignas(32) double notional_lanes[4];
  alignas(32) double volume_lanes[4];
  _mm256_store_pd(notional_lanes, notional);
  _mm256_store_pd(volume_lanes, volume);
  double notional_sum = notional_lanes[0] + notional_lanes[1] + notional_lanes[2] + notional_lanes[3];
  total_volume = volume_lanes[0] + volume_lanes[1] + volume_lanes[2] + volume_lanes[3];
  for (; i < count; ++i) {
    notional_sum += ticks[i].price * ticks[i].size;
    total_volume += ticks[i].size;
  }
  return notional_sum;
#else
  return sum_product_scalar(ticks, count, total_volume);
#endif
}

template class StreamingAnalyticsEngine<>;

}  // namespace lsae
