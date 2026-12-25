#include "neato_matter.h"

#include "esphome/core/log.h"

#include <esp_matter.h>
#include <esp_matter_identify.h>
#include <app-common/zap-generated/cluster-objects.h>
#include <app/clusters/mode-base-server/mode-base-server.h>
#include <app/clusters/operational-state-server/CodegenIntegration.h>
#include <platform/PlatformManager.h>

#include <cmath>

namespace esphome::neato_matter {

static const char *const TAG = "neato_matter";

using namespace chip::app::Clusters;
using namespace chip::literals;
using ModeTagType = chip::app::Clusters::detail::Structs::ModeTagStruct::Type;
using ModeOptionType = chip::app::Clusters::detail::Structs::ModeOptionStruct::Type;

static constexpr uint8_t kRunModeIdle = 0;
static constexpr uint8_t kRunModeCleaning = 1;

static NeatoMatter *g_parent = nullptr;
static RvcOperationalState::Instance *g_op_state = nullptr;
static ModeBase::Instance *g_run_mode = nullptr;
static ModeBase::Instance *g_clean_mode = nullptr;

static void set_op_state_locked(uint8_t state) {
  if (g_op_state != nullptr)
    (void) g_op_state->SetOperationalState(state);
}

// Shared helpers for the two ModeBase delegates.
template<size_t N>
static CHIP_ERROR copy_label(const ModeOptionType (&modes)[N], uint8_t index, chip::MutableCharSpan &label) {
  if (index >= N)
    return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
  return chip::CopyCharSpanToMutableCharSpan(modes[index].label, label);
}

template<size_t N>
static CHIP_ERROR copy_value(const ModeOptionType (&modes)[N], uint8_t index, uint8_t &value) {
  if (index >= N)
    return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
  value = modes[index].mode;
  return CHIP_NO_ERROR;
}

template<size_t N>
static CHIP_ERROR copy_tags(const ModeOptionType (&modes)[N], uint8_t index,
                            chip::app::DataModel::List<ModeTagType> &tags) {
  if (index >= N)
    return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
  if (tags.size() < modes[index].modeTags.size())
    return CHIP_ERROR_INVALID_ARGUMENT;
  std::copy(modes[index].modeTags.begin(), modes[index].modeTags.end(), tags.begin());
  tags.reduce_size(modes[index].modeTags.size());
  return CHIP_NO_ERROR;
}

// RVC Run Mode: Idle and Cleaning. Apple Home's play/stop maps to these.
class RunModeDelegate : public ModeBase::Delegate {
 public:
  CHIP_ERROR Init() override { return CHIP_NO_ERROR; }
  CHIP_ERROR GetModeLabelByIndex(uint8_t i, chip::MutableCharSpan &label) override { return copy_label(modes_, i, label); }
  CHIP_ERROR GetModeValueByIndex(uint8_t i, uint8_t &value) override { return copy_value(modes_, i, value); }
  CHIP_ERROR GetModeTagsByIndex(uint8_t i, chip::app::DataModel::List<ModeTagType> &tags) override {
    return copy_tags(modes_, i, tags);
  }

  void HandleChangeToMode(uint8_t new_mode, ModeBase::Commands::ChangeToModeResponse::Type &response) override {
    if (new_mode == kRunModeCleaning) {
      g_parent->store_running(true);
      g_parent->queue_command(CMD_START);
      set_op_state_locked(chip::to_underlying(OperationalState::OperationalStateEnum::kRunning));
    } else {
      bool was_running = g_parent->is_running();
      g_parent->store_running(false);
      g_parent->queue_command(CMD_STOP);
      set_op_state_locked(chip::to_underlying(OperationalState::OperationalStateEnum::kStopped));
      if (was_running && g_op_state != nullptr)
        g_op_state->OnOperationCompletionDetected(chip::to_underlying(OperationalState::ErrorStateEnum::kNoError));
    }
    response.status = chip::to_underlying(ModeBase::StatusCode::kSuccess);
  }

 private:
  ModeTagType tags_idle_[1] = {{.value = chip::to_underlying(RvcRunMode::ModeTag::kIdle)}};
  ModeTagType tags_cleaning_[1] = {{.value = chip::to_underlying(RvcRunMode::ModeTag::kCleaning)}};
  const ModeOptionType modes_[2] = {
      {.label = "Vila"_span, .mode = kRunModeIdle, .modeTags = chip::app::DataModel::List<const ModeTagType>(tags_idle_)},
      {.label = "Städar"_span,
       .mode = kRunModeCleaning,
       .modeTags = chip::app::DataModel::List<const ModeTagType>(tags_cleaning_)},
  };
};

// RVC Clean Mode: Neato's Eco and Turbo power settings.
class CleanModeDelegate : public ModeBase::Delegate {
 public:
  CHIP_ERROR Init() override { return CHIP_NO_ERROR; }
  CHIP_ERROR GetModeLabelByIndex(uint8_t i, chip::MutableCharSpan &label) override { return copy_label(modes_, i, label); }
  CHIP_ERROR GetModeValueByIndex(uint8_t i, uint8_t &value) override { return copy_value(modes_, i, value); }
  CHIP_ERROR GetModeTagsByIndex(uint8_t i, chip::app::DataModel::List<ModeTagType> &tags) override {
    return copy_tags(modes_, i, tags);
  }

  void HandleChangeToMode(uint8_t new_mode, ModeBase::Commands::ChangeToModeResponse::Type &response) override {
    g_parent->store_clean_mode(static_cast<CleanMode>(new_mode));
    g_parent->queue_command(CMD_CLEAN_MODE);
    response.status = chip::to_underlying(ModeBase::StatusCode::kSuccess);
  }

 private:
  ModeTagType tags_eco_[2] = {{.value = chip::to_underlying(RvcCleanMode::ModeTag::kVacuum)},
                              {.value = chip::to_underlying(RvcCleanMode::ModeTag::kQuiet)}};
  ModeTagType tags_turbo_[2] = {{.value = chip::to_underlying(RvcCleanMode::ModeTag::kVacuum)},
                                {.value = chip::to_underlying(RvcCleanMode::ModeTag::kMax)}};
  const ModeOptionType modes_[2] = {
      {.label = "Eco"_span,
       .mode = static_cast<uint8_t>(CleanMode::ECO),
       .modeTags = chip::app::DataModel::List<const ModeTagType>(tags_eco_)},
      {.label = "Turbo"_span,
       .mode = static_cast<uint8_t>(CleanMode::TURBO),
       .modeTags = chip::app::DataModel::List<const ModeTagType>(tags_turbo_)},
  };
};

// RVC Operational State: pause, resume and go home.
class OpStateDelegate : public RvcOperationalState::Delegate {
 public:
  chip::app::DataModel::Nullable<uint32_t> GetCountdownTime() override { return {}; }

  CHIP_ERROR GetOperationalStateAtIndex(size_t index, OperationalState::GenericOperationalState &state) override {
    if (index >= kNumStates)
      return CHIP_ERROR_NOT_FOUND;
    state = OperationalState::GenericOperationalState(kStates[index]);
    return CHIP_NO_ERROR;
  }

  CHIP_ERROR GetOperationalPhaseAtIndex(size_t, chip::MutableCharSpan &) override { return CHIP_ERROR_NOT_FOUND; }

  void HandlePauseStateCallback(OperationalState::GenericOperationalError &err) override {
    g_parent->queue_command(CMD_PAUSE);
    set_op_state_locked(chip::to_underlying(OperationalState::OperationalStateEnum::kPaused));
    err.Set(chip::to_underlying(OperationalState::ErrorStateEnum::kNoError));
  }

  void HandleResumeStateCallback(OperationalState::GenericOperationalError &err) override {
    g_parent->queue_command(CMD_RESUME);
    set_op_state_locked(chip::to_underlying(OperationalState::OperationalStateEnum::kRunning));
    err.Set(chip::to_underlying(OperationalState::ErrorStateEnum::kNoError));
  }

  void HandleGoHomeCommandCallback(OperationalState::GenericOperationalError &err) override {
    g_parent->store_running(false);
    g_parent->queue_command(CMD_GO_HOME);
    set_op_state_locked(chip::to_underlying(RvcOperationalState::OperationalStateEnum::kSeekingCharger));
    err.Set(chip::to_underlying(OperationalState::ErrorStateEnum::kNoError));
  }

 private:
  static constexpr size_t kNumStates = 7;
  const uint8_t kStates[kNumStates] = {
      chip::to_underlying(OperationalState::OperationalStateEnum::kStopped),
      chip::to_underlying(OperationalState::OperationalStateEnum::kRunning),
      chip::to_underlying(OperationalState::OperationalStateEnum::kPaused),
      chip::to_underlying(OperationalState::OperationalStateEnum::kError),
      chip::to_underlying(RvcOperationalState::OperationalStateEnum::kSeekingCharger),
      chip::to_underlying(RvcOperationalState::OperationalStateEnum::kCharging),
      chip::to_underlying(RvcOperationalState::OperationalStateEnum::kDocked),
  };
};

// Apple Home's "Play sound" sends Identify. esphome-matter creates the node
// without an identification callback, so register one here.
static esp_err_t identification_cb(esp_matter::identification::callback_type_t type, uint16_t endpoint_id,
                                   uint8_t effect_id, uint8_t effect_variant, void *priv_data) {
  if (g_parent != nullptr && (type == esp_matter::identification::START || type == esp_matter::identification::EFFECT))
    g_parent->queue_command(CMD_IDENTIFY);
  return ESP_OK;
}

static RunModeDelegate run_mode_delegate;
static CleanModeDelegate clean_mode_delegate;
static OpStateDelegate op_state_delegate;

void NeatoMatter::setup() {
  g_parent = this;
  esp_matter::identification::set_callback(&identification_cb);
  chip::DeviceLayer::PlatformMgr().LockChipStack();
  bool ok = true;

  g_run_mode = new ModeBase::Instance(&run_mode_delegate, this->endpoint_, RvcRunMode::Id, 0);
  if (g_run_mode->Init() != CHIP_NO_ERROR) {
    ESP_LOGE(TAG, "RVC Run Mode init failed");
    ok = false;
  }

  if (esp_matter::cluster::get(this->endpoint_, RvcCleanMode::Id) != nullptr) {
    g_clean_mode = new ModeBase::Instance(&clean_mode_delegate, this->endpoint_, RvcCleanMode::Id, 0);
    if (g_clean_mode->Init() != CHIP_NO_ERROR) {
      ESP_LOGE(TAG, "RVC Clean Mode init failed");
      ok = false;
    }
  }

  g_op_state = new RvcOperationalState::Instance(&op_state_delegate, this->endpoint_);
  if (g_op_state->Init() != CHIP_NO_ERROR) {
    ESP_LOGE(TAG, "RVC Operational State init failed");
    ok = false;
  } else {
    set_op_state_locked(chip::to_underlying(RvcOperationalState::OperationalStateEnum::kDocked));
  }

  // Power Source: BatPercentRemaining is optional, so esp-matter does not
  // create it by default. Add it so Apple Home can show the battery level.
  if (auto *ps = esp_matter::cluster::get(this->endpoint_, PowerSource::Id)) {
    if (esp_matter::attribute::get(ps, PowerSource::Attributes::BatPercentRemaining::Id) == nullptr) {
      esp_matter::attribute::create(ps, PowerSource::Attributes::BatPercentRemaining::Id,
                                    esp_matter::ATTRIBUTE_FLAG_NULLABLE,
                                    esp_matter_attr_val(nullable<uint8_t>()));
    }
    this->has_power_source_ = true;
  }

  chip::DeviceLayer::PlatformMgr().UnlockChipStack();
  if (!ok) {
    this->mark_failed();
    return;
  }
  this->ready_ = true;
}

void NeatoMatter::loop() {
  uint32_t pending = this->pending_.exchange(0);
  if (pending == 0)
    return;
  if (pending & CMD_STOP)
    this->stop_trigger_.trigger();
  if (pending & CMD_PAUSE)
    this->pause_trigger_.trigger();
  if (pending & CMD_CLEAN_MODE)
    this->clean_mode_trigger_.trigger(this->clean_mode() == CleanMode::TURBO ? "turbo" : "eco");
  if (pending & CMD_START)
    this->start_trigger_.trigger();
  if (pending & CMD_RESUME)
    this->resume_trigger_.trigger();
  if (pending & CMD_GO_HOME)
    this->go_home_trigger_.trigger();
  if (pending & CMD_IDENTIFY)
    this->identify_trigger_.trigger();
}

void NeatoMatter::set_state(RvcState state) {
  if (!this->ready_)
    return;
  uint8_t value;
  switch (state) {
    case RvcState::RUNNING:
      value = chip::to_underlying(OperationalState::OperationalStateEnum::kRunning);
      break;
    case RvcState::PAUSED:
      value = chip::to_underlying(OperationalState::OperationalStateEnum::kPaused);
      break;
    case RvcState::ERROR:
      value = chip::to_underlying(OperationalState::OperationalStateEnum::kError);
      break;
    case RvcState::SEEKING_CHARGER:
      value = chip::to_underlying(RvcOperationalState::OperationalStateEnum::kSeekingCharger);
      break;
    case RvcState::CHARGING:
      value = chip::to_underlying(RvcOperationalState::OperationalStateEnum::kCharging);
      break;
    case RvcState::DOCKED:
      value = chip::to_underlying(RvcOperationalState::OperationalStateEnum::kDocked);
      break;
    case RvcState::STOPPED:
    default:
      value = chip::to_underlying(OperationalState::OperationalStateEnum::kStopped);
      break;
  }
  bool running = state == RvcState::RUNNING || state == RvcState::PAUSED;
  bool was_running = this->is_running();
  this->store_running(running);

  chip::DeviceLayer::PlatformMgr().LockChipStack();
  set_op_state_locked(value);
  // Keep Run Mode in step with what the robot actually does, for example
  // when someone presses the button on the robot itself.
  if (g_run_mode != nullptr) {
    uint8_t run_mode = running ? kRunModeCleaning : kRunModeIdle;
    if (g_run_mode->GetCurrentMode() != run_mode)
      (void) g_run_mode->UpdateCurrentMode(run_mode);
  }
  if (was_running && !running && state != RvcState::ERROR && g_op_state != nullptr)
    g_op_state->OnOperationCompletionDetected(chip::to_underlying(OperationalState::ErrorStateEnum::kNoError));
  chip::DeviceLayer::PlatformMgr().UnlockChipStack();
  ESP_LOGD(TAG, "State -> %u", value);
}

void NeatoMatter::report_error(RvcError error) {
  if (!this->ready_)
    return;
  // The robot repeats its error every poll; only changes go to Matter, so
  // Apple Home gets one notification per error, not one every two seconds.
  if (error == this->last_error_)
    return;
  this->last_error_ = error;
  uint8_t value;
  switch (error) {
    case RvcError::UNABLE_TO_START:
      value = chip::to_underlying(OperationalState::ErrorStateEnum::kUnableToStartOrResume);
      break;
    case RvcError::UNABLE_TO_COMPLETE:
      value = chip::to_underlying(OperationalState::ErrorStateEnum::kUnableToCompleteOperation);
      break;
    case RvcError::FAILED_TO_FIND_DOCK:
      value = chip::to_underlying(RvcOperationalState::ErrorStateEnum::kFailedToFindChargingDock);
      break;
    case RvcError::STUCK:
      value = chip::to_underlying(RvcOperationalState::ErrorStateEnum::kStuck);
      break;
    case RvcError::DUST_BIN_MISSING:
      value = chip::to_underlying(RvcOperationalState::ErrorStateEnum::kDustBinMissing);
      break;
    case RvcError::DUST_BIN_FULL:
      value = chip::to_underlying(RvcOperationalState::ErrorStateEnum::kDustBinFull);
      break;
    case RvcError::NONE:
    default:
      value = chip::to_underlying(OperationalState::ErrorStateEnum::kNoError);
      break;
  }
  chip::DeviceLayer::PlatformMgr().LockChipStack();
  if (g_op_state != nullptr) {
    if (error == RvcError::NONE) {
      // Clearing an error: go back to a neutral state.
      if (g_op_state->GetCurrentOperationalState() ==
          chip::to_underlying(OperationalState::OperationalStateEnum::kError))
        set_op_state_locked(chip::to_underlying(OperationalState::OperationalStateEnum::kStopped));
    } else {
      // Sets OperationalError, moves the state to Error and sends the
      // OperationalError event, which Apple Home shows as a notification.
      g_op_state->OnOperationalErrorDetected(OperationalState::GenericOperationalError(value));
    }
  }
  chip::DeviceLayer::PlatformMgr().UnlockChipStack();
  ESP_LOGD(TAG, "Error -> 0x%02X", value);
}

void NeatoMatter::set_clean_mode(CleanMode mode) {
  this->store_clean_mode(mode);
  if (!this->ready_ || g_clean_mode == nullptr)
    return;
  chip::DeviceLayer::PlatformMgr().LockChipStack();
  if (g_clean_mode->GetCurrentMode() != static_cast<uint8_t>(mode))
    (void) g_clean_mode->UpdateCurrentMode(static_cast<uint8_t>(mode));
  chip::DeviceLayer::PlatformMgr().UnlockChipStack();
}

void NeatoMatter::set_battery(float percent, bool charging, bool external_power) {
  if (!this->ready_ || !this->has_power_source_ || std::isnan(percent))
    return;
  if (percent < 0)
    percent = 0;
  if (percent > 100)
    percent = 100;
  // Matter reports battery in half percent (0..200).
  uint8_t half = static_cast<uint8_t>(std::lround(percent * 2));
  uint8_t level = percent < 10 ? chip::to_underlying(PowerSource::BatChargeLevelEnum::kCritical)
                  : percent < 20 ? chip::to_underlying(PowerSource::BatChargeLevelEnum::kWarning)
                                 : chip::to_underlying(PowerSource::BatChargeLevelEnum::kOk);
  uint8_t state = external_power && percent >= 99 ? chip::to_underlying(PowerSource::BatChargeStateEnum::kIsAtFullCharge)
                  : charging                        ? chip::to_underlying(PowerSource::BatChargeStateEnum::kIsCharging)
                                                    : chip::to_underlying(PowerSource::BatChargeStateEnum::kIsNotCharging);
  if (half == this->last_battery_half_ && state == this->last_charge_state_)
    return;
  this->last_battery_half_ = half;
  this->last_charge_state_ = state;

  chip::DeviceLayer::PlatformMgr().LockChipStack();
  esp_matter_attr_val_t v = esp_matter_attr_val(nullable<uint8_t>(half));
  esp_matter::attribute::update(this->endpoint_, PowerSource::Id, PowerSource::Attributes::BatPercentRemaining::Id, &v);
  v = esp_matter_enum8(level);
  esp_matter::attribute::update(this->endpoint_, PowerSource::Id, PowerSource::Attributes::BatChargeLevel::Id, &v);
  if (esp_matter::attribute::get(this->endpoint_, PowerSource::Id, PowerSource::Attributes::BatChargeState::Id) != nullptr) {
    v = esp_matter_enum8(state);
    esp_matter::attribute::update(this->endpoint_, PowerSource::Id, PowerSource::Attributes::BatChargeState::Id, &v);
  }
  chip::DeviceLayer::PlatformMgr().UnlockChipStack();
  ESP_LOGD(TAG, "Battery -> %.0f%% (level %u, state %u)", percent, level, state);
}

void NeatoMatter::dump_config() {
  ESP_LOGCONFIG(TAG, "Neato Matter RVC:");
  ESP_LOGCONFIG(TAG, "  Endpoint: %u", this->endpoint_);
  ESP_LOGCONFIG(TAG, "  Clean modes: %s", g_clean_mode != nullptr ? "Eco, Turbo" : "off");
  ESP_LOGCONFIG(TAG, "  Battery: %s", YESNO(this->has_power_source_));
  ESP_LOGCONFIG(TAG, "  Ready: %s", YESNO(this->ready_));
}

}  // namespace esphome::neato_matter
