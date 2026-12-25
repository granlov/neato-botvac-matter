#pragma once

#include <atomic>
#include <deque>
#include <cstdint>
#include <mutex>
#include <string>

#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/core/automation.h"
#include "esphome/core/component.h"

#include <esp_https_server.h>

namespace esphome::neato_cloud {

// One upload waiting to be forwarded to the Worker.
struct PendingUpload {
  uint8_t *data{nullptr};
  size_t size{0};
  std::string serial;
  std::string job;
  bool is_map{false};
};

class NeatoCloud : public Component {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::AFTER_CONNECTION; }

  void set_upload_url(const std::string &url) { this->upload_url_ = url; }
  void set_event_url(const std::string &url) { this->event_url_ = url; }
  void set_device_token(const std::string &token) { this->device_token_ = token; }
  void set_certificate(const std::string &pem) { this->certificate_ = pem; }
  void set_private_key(const std::string &pem) { this->private_key_ = pem; }
  void set_port(uint16_t port) { this->port_ = port; }
  void set_max_upload(size_t bytes) { this->max_upload_ = bytes; }
  /// Test mode: pass the robot's raw TCP stream on to host:port instead of
  /// terminating TLS here (used to test with a TLS 1.0 capable server).
  void set_forward_to(const std::string &host, uint16_t port) { this->forward_host_ = host; this->forward_port_ = port; }
  void set_status_sensor(text_sensor::TextSensor *s) { this->status_sensor_ = s; }
  void set_last_request_sensor(text_sensor::TextSensor *s) { this->last_request_sensor_ = s; }

  /// Called from the TLS layer (server task).
  void note_tls_(bool ok, int code);

  /// Queue a notification event for the Worker (main loop). Sent by the
  /// forward task, so the caller never blocks on the network.
  void send_event(const std::string &type, const std::string &code, const std::string &text, int value,
                  bool test = false);

 protected:
  static esp_err_t handle_request_(httpd_req_t *req);
  esp_err_t handle_(httpd_req_t *req);
  esp_err_t handle_s3_upload_(httpd_req_t *req, const std::string &content_type, uint8_t *body, size_t len);
  static void forward_task_(void *arg);
  static void tcp_forward_task_(void *arg);
  bool forward_(const PendingUpload &up);
  bool post_json_(const std::string &json, bool test);

  // Thread-safe hand-off from the server/forward tasks to the main loop.
  void set_status_(const std::string &s);
  void note_request_(const std::string &s);

  std::string upload_url_;
  std::string event_url_;
  std::string device_token_;
  std::string certificate_;
  std::string private_key_;
  uint16_t port_{443};
  std::string forward_host_;
  uint16_t forward_port_{0};
  size_t max_upload_{4 * 1024 * 1024};
  httpd_handle_t server_{nullptr};

  std::mutex lock_;
  PendingUpload pending_;          // guarded by lock_
  std::deque<std::pair<std::string, bool>> events_;  // (json, test), guarded by lock_
  std::string next_status_;        // guarded by lock_
  std::string next_last_request_;  // guarded by lock_
  bool has_status_{false}, has_last_request_{false};
  TaskHandle_t forward_task_handle_{nullptr};

  std::atomic<uint32_t> requests_{0};
  std::atomic<uint32_t> maps_forwarded_{0};
  std::atomic<uint32_t> tls_ok_{0};
  std::atomic<uint32_t> tls_failed_{0};

  text_sensor::TextSensor *status_sensor_{nullptr};
  text_sensor::TextSensor *last_request_sensor_{nullptr};
};

template<typename... Ts> class SendEventAction : public Action<Ts...> {
 public:
  explicit SendEventAction(NeatoCloud *parent) : parent_(parent) {}
  TEMPLATABLE_VALUE(std::string, type)
  TEMPLATABLE_VALUE(std::string, code)
  TEMPLATABLE_VALUE(std::string, text)
  TEMPLATABLE_VALUE(int, value)
  void set_test(bool test) { this->test_ = test; }
  void play(const Ts &...x) override {
    this->parent_->send_event(this->type_.value(x...), this->code_.value_or(x..., ""), this->text_.value_or(x..., ""),
                              this->value_.value_or(x..., -1), this->test_);
  }

 protected:
  NeatoCloud *parent_;
  bool test_{false};
};

}  // namespace esphome::neato_cloud
