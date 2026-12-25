#pragma once

#include <atomic>
#include <string>

#include "esphome/core/automation.h"
#include "esphome/core/component.h"

namespace esphome::neato_matter {

// Mirrors RvcOperationalState / OperationalState state values we use.
enum class RvcState : uint8_t {
  STOPPED,
  RUNNING,
  PAUSED,
  ERROR,
  SEEKING_CHARGER,
  CHARGING,
  DOCKED,
};

enum class RvcError : uint8_t {
  NONE,
  UNABLE_TO_START,
  UNABLE_TO_COMPLETE,
  FAILED_TO_FIND_DOCK,
  STUCK,
  DUST_BIN_MISSING,
  DUST_BIN_FULL,
};

// Neato's own power settings, exposed as RVC Clean Mode options.
enum class CleanMode : uint8_t { ECO = 0, TURBO = 1 };

// Commands that arrive from Matter on the CHIP thread. They are queued and
// handled in loop() so that ESPHome automations always run on the main loop.
enum PendingCommand : uint32_t {
  CMD_START = 1 << 0,
  CMD_STOP = 1 << 1,
  CMD_PAUSE = 1 << 2,
  CMD_RESUME = 1 << 3,
  CMD_GO_HOME = 1 << 4,
  CMD_CLEAN_MODE = 1 << 5,
  CMD_IDENTIFY = 1 << 6,
};

class NeatoMatter : public Component {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  // Must run after the matter component has called esp_matter::start().
  float get_setup_priority() const override {
    return setup_priority::AFTER_CONNECTION - 10.0f;
  }

  void set_endpoint(uint16_t endpoint) { this->endpoint_ = endpoint; }

  Trigger<> *get_start_trigger() { return &this->start_trigger_; }
  Trigger<> *get_stop_trigger() { return &this->stop_trigger_; }
  Trigger<> *get_pause_trigger() { return &this->pause_trigger_; }
  Trigger<> *get_resume_trigger() { return &this->resume_trigger_; }
  Trigger<> *get_go_home_trigger() { return &this->go_home_trigger_; }
  Trigger<std::string> *get_clean_mode_trigger() { return &this->clean_mode_trigger_; }
  Trigger<> *get_identify_trigger() { return &this->identify_trigger_; }

  // Called from ESPHome (main loop). These take the CHIP stack lock.
  void set_state(RvcState state);
  void report_error(RvcError error);
  void set_clean_mode(CleanMode mode);
  // Battery for the Power Source cluster (if present on the endpoint).
  void set_battery(float percent, bool charging, bool external_power);

  // Called from the Matter delegates (CHIP thread).
  void queue_command(PendingCommand cmd) { this->pending_.fetch_or(cmd); }
  CleanMode clean_mode() const { return this->clean_mode_.load(); }
  void store_clean_mode(CleanMode mode) { this->clean_mode_.store(mode); }
  bool is_running() const { return this->running_.load(); }
  void store_running(bool running) { this->running_.store(running); }

 protected:
  uint16_t endpoint_{1};
  bool ready_{false};
  bool has_power_source_{false};
  RvcError last_error_{RvcError::NONE};
  uint8_t last_battery_half_{255};
  uint8_t last_charge_state_{255};
  std::atomic<uint32_t> pending_{0};
  std::atomic<CleanMode> clean_mode_{CleanMode::ECO};
  std::atomic<bool> running_{false};

  Trigger<> start_trigger_;
  Trigger<> stop_trigger_;
  Trigger<> pause_trigger_;
  Trigger<> resume_trigger_;
  Trigger<> go_home_trigger_;
  Trigger<std::string> clean_mode_trigger_;
  Trigger<> identify_trigger_;
};

template<typename... Ts> class SetStateAction : public Action<Ts...> {
 public:
  explicit SetStateAction(NeatoMatter *parent) : parent_(parent) {}
  void set_state(RvcState state) { this->state_ = state; }
  void play(const Ts &...x) override { this->parent_->set_state(this->state_); }

 protected:
  NeatoMatter *parent_;
  RvcState state_{RvcState::STOPPED};
};

template<typename... Ts> class ReportErrorAction : public Action<Ts...> {
 public:
  explicit ReportErrorAction(NeatoMatter *parent) : parent_(parent) {}
  void set_error(RvcError error) { this->error_ = error; }
  void play(const Ts &...x) override { this->parent_->report_error(this->error_); }

 protected:
  NeatoMatter *parent_;
  RvcError error_{RvcError::NONE};
};

template<typename... Ts> class SetBatteryAction : public Action<Ts...> {
 public:
  explicit SetBatteryAction(NeatoMatter *parent) : parent_(parent) {}
  TEMPLATABLE_VALUE(float, percent)
  TEMPLATABLE_VALUE(bool, charging)
  TEMPLATABLE_VALUE(bool, external_power)
  void play(const Ts &...x) override {
    this->parent_->set_battery(this->percent_.value(x...), this->charging_.value_or(x..., false),
                               this->external_power_.value_or(x..., false));
  }

 protected:
  NeatoMatter *parent_;
};

template<typename... Ts> class SetCleanModeAction : public Action<Ts...> {
 public:
  explicit SetCleanModeAction(NeatoMatter *parent) : parent_(parent) {}
  void set_mode(CleanMode mode) { this->mode_ = mode; }
  void play(const Ts &...x) override { this->parent_->set_clean_mode(this->mode_); }

 protected:
  NeatoMatter *parent_;
  CleanMode mode_{CleanMode::ECO};
};

}  // namespace esphome::neato_matter
