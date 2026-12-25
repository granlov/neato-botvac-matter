#include "neato_cloud.h"

#include <cstring>
#include <ctime>

#include "esphome/core/log.h"

#include <esp_crt_bundle.h>
#include <esp_tls.h>
#include <esp_event.h>
#include <lwip/sockets.h>
#include <lwip/netdb.h>
#include <esp_heap_caps.h>
#include <esp_http_client.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

namespace esphome::neato_cloud {

static const char *const TAG = "neato_cloud";

static constexpr const char *ACCEPT_BEEHIVE = "application/vnd.neato.beehive.v1+json";
static constexpr const char *ACCEPT_NUCLEO = "application/vnd.neato.cometa.v1";
static constexpr size_t MAX_SMALL_BODY = 16 * 1024;

static uint8_t *alloc_buffer(size_t n) {
  // Prefer PSRAM: uploads can be a few hundred kB.
  auto *p = static_cast<uint8_t *>(heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
  if (p == nullptr)
    p = static_cast<uint8_t *>(heap_caps_malloc(n, MALLOC_CAP_8BIT));
  return p;
}

static std::string header(httpd_req_t *req, const char *name, size_t max = 256) {
  size_t len = httpd_req_get_hdr_value_len(req, name);
  if (len == 0 || len > max)
    return "";
  std::string v(len + 1, '\0');
  if (httpd_req_get_hdr_value_str(req, name, v.data(), v.size()) != ESP_OK)
    return "";
  v.resize(len);
  return v;
}

// "NEATOBOT <serial>:<signature>" -> serial. Only the serial is ever logged.
static std::string robot_serial(httpd_req_t *req) {
  std::string auth = header(req, "Authorization", 512);
  const std::string prefix = "NEATOBOT ";
  if (auth.rfind(prefix, 0) != 0)
    return "";
  auto colon = auth.find(':', prefix.size());
  std::string serial = auth.substr(prefix.size(), colon == std::string::npos ? std::string::npos : colon - prefix.size());
  if (serial.size() > 64)
    serial.resize(64);
  return serial;
}

// Very small JSON string lookup: "key":"value". Enough for group_id.
static std::string json_string(const std::string &body, const char *key) {
  std::string needle = std::string("\"") + key + "\"";
  auto k = body.find(needle);
  if (k == std::string::npos)
    return "";
  auto q1 = body.find('"', body.find(':', k + needle.size()) + 1);
  auto q2 = q1 == std::string::npos ? q1 : body.find('"', q1 + 1);
  if (q2 == std::string::npos)
    return "";
  return body.substr(q1 + 1, q2 - q1 - 1);
}

static bool safe_token(const std::string &s) {
  if (s.empty() || s.size() > 128)
    return false;
  for (char c : s)
    if (!(isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '_' || c == '.'))
      return false;
  return true;
}

static esp_err_t send(httpd_req_t *req, const char *status, const std::string &body) {
  httpd_resp_set_status(req, status);
  httpd_resp_set_type(req, "application/json");
  return httpd_resp_send(req, body.data(), body.size());
}

// TLS diagnostics: a handshake that fails (for example because the robot
// does not accept our certificate) never reaches the HTTP handlers, so count
// it here to tell "the robot never called" from "the robot hung up".
static NeatoCloud *g_cloud = nullptr;

// The TLS error code is cleared before the user callback runs, but it is
// posted as an HTTPS server event first; keep it from there.
static std::atomic<int> g_last_tls_code{0};

static void https_event_handler(void *, esp_event_base_t, int32_t id, void *data) {
  if (id == HTTPS_SERVER_EVENT_ERROR && data != nullptr)
    g_last_tls_code = static_cast<esp_https_server_last_error_t *>(data)->esp_tls_error_code;
}

static void tls_user_cb(esp_https_server_user_cb_arg_t *arg) {
  if (g_cloud == nullptr || arg == nullptr)
    return;
  if (arg->user_cb_state == HTTPD_SSL_USER_CB_SESS_ERROR) {
    g_cloud->note_tls_(false, g_last_tls_code.load());
  } else if (arg->user_cb_state == HTTPD_SSL_USER_CB_SESS_CREATE) {
    g_cloud->note_tls_(true, 0);
  }
}

void NeatoCloud::note_tls_(bool ok, int code) {
  if (ok) {
    this->tls_ok_++;
  } else {
    this->tls_failed_++;
  }
  char buf[96];
  snprintf(buf, sizeof(buf), "TLS: %u lyckade, %u avbrutna%s", (unsigned) this->tls_ok_.load(),
           (unsigned) this->tls_failed_.load(), ok ? "" : "");
  if (!ok) {
    char tail[40];
    snprintf(tail, sizeof(tail), " (senast fel -0x%04X)", (unsigned) (-code & 0xFFFF));
    strncat(buf, tail, sizeof(buf) - strlen(buf) - 1);
  }
  this->note_request_(buf);
}

// Test mode. The test machine dials in on port+1 (its firewall only allows
// outgoing connections) and waits; when the robot connects on port, the two
// sockets are joined and the raw TLS stream passes through untouched.
static int listen_on(uint16_t port) {
  int ls = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  int yes = 1;
  setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(port);
  addr.sin_addr.s_addr = htonl(INADDR_ANY);
  if (bind(ls, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) != 0 || listen(ls, 2) != 0) {
    close(ls);
    return -1;
  }
  return ls;
}

void NeatoCloud::tcp_forward_task_(void *arg) {
  auto *self = static_cast<NeatoCloud *>(arg);
  int robot_ls = listen_on(self->port_);
  int back_ls = listen_on(self->port_ + 1);
  if (robot_ls < 0 || back_ls < 0) {
    self->set_status_("Testläge: kunde inte lyssna");
    vTaskDelete(nullptr);
    return;
  }
  in_addr allowed{};
  inet_aton(self->forward_host_.c_str(), &allowed);
  uint32_t count = 0;
  static uint8_t buf[1460];
  int back = -1;
  for (;;) {
    // 1. Wait for the test machine to dial in (only from its address).
    while (back < 0) {
      sockaddr_in peer{};
      socklen_t plen = sizeof(peer);
      int b = accept(back_ls, reinterpret_cast<sockaddr *>(&peer), &plen);
      if (b < 0)
        continue;
      if (peer.sin_addr.s_addr != allowed.s_addr) {
        close(b);
        continue;
      }
      back = b;
    }
    // 2. Wait for the robot.
    sockaddr_in peer{};
    socklen_t plen = sizeof(peer);
    int c = accept(robot_ls, reinterpret_cast<sockaddr *>(&peer), &plen);
    if (c < 0)
      continue;
    count++;
    char ip[16];
    inet_ntoa_r(peer.sin_addr, ip, sizeof(ip));
    char m[80];
    snprintf(m, sizeof(m), "Testläge: %u anslutningar, senast från %s", (unsigned) count, ip);
    self->note_request_(m);
    // 3. Pipe both ways until either side closes or 60 s of silence.
    for (;;) {
      fd_set rd;
      FD_ZERO(&rd);
      FD_SET(c, &rd);
      FD_SET(back, &rd);
      timeval idle{60, 0};
      int n = lwip_select(std::max(c, back) + 1, &rd, nullptr, nullptr, &idle);
      if (n <= 0)
        break;
      int from = FD_ISSET(c, &rd) ? c : back, to_fd = from == c ? back : c;
      int r = lwip_recv(from, buf, sizeof(buf), 0);
      if (r <= 0 || lwip_send(to_fd, buf, r, 0) != r)
        break;
    }
    close(c);
    close(back);
    back = -1;
  }
}

void NeatoCloud::setup() {
  g_cloud = this;
  if (!this->forward_host_.empty()) {
    xTaskCreate(&NeatoCloud::tcp_forward_task_, "neato_tcpfwd", 6144, this, 5, nullptr);
    this->set_status_("Testläge: skickar vidare till " + this->forward_host_);
    return;
  }
  httpd_ssl_config_t conf = HTTPD_SSL_CONFIG_DEFAULT();
  conf.servercert = reinterpret_cast<const uint8_t *>(this->certificate_.c_str());
  conf.servercert_len = this->certificate_.size() + 1;
  conf.prvtkey_pem = reinterpret_cast<const uint8_t *>(this->private_key_.c_str());
  conf.prvtkey_len = this->private_key_.size() + 1;
  conf.port_secure = this->port_;
  conf.httpd.ctrl_port = 32790;  // ESPHome's web server uses the default one
  conf.httpd.max_open_sockets = 3;
  conf.httpd.stack_size = 8192;
  conf.httpd.uri_match_fn = httpd_uri_match_wildcard;
  conf.httpd.lru_purge_enable = true;
  conf.user_cb = &tls_user_cb;
  esp_event_handler_register(ESP_HTTPS_SERVER_EVENT, HTTPS_SERVER_EVENT_ERROR, &https_event_handler, nullptr);

  if (httpd_ssl_start(&this->server_, &conf) != ESP_OK) {
    ESP_LOGE(TAG, "Could not start the HTTPS server on port %u", this->port_);
    this->mark_failed();
    return;
  }
  for (auto method : {HTTP_GET, HTTP_POST, HTTP_PUT, HTTP_DELETE}) {
    httpd_uri_t uri{};
    uri.uri = "/*";
    uri.method = method;
    uri.handler = &NeatoCloud::handle_request_;
    uri.user_ctx = this;
    httpd_register_uri_handler(this->server_, &uri);
  }
  xTaskCreate(&NeatoCloud::forward_task_, "neato_fwd", 8192, this, 5, &this->forward_task_handle_);
  this->set_status_("Väntar på roboten");
}

void NeatoCloud::loop() {
  std::string status, last;
  bool new_status = false, new_last = false;
  {
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->has_status_) { status.swap(this->next_status_); this->has_status_ = false; new_status = true; }
    if (this->has_last_request_) { last.swap(this->next_last_request_); this->has_last_request_ = false; new_last = true; }
  }
  if (new_status) {
    ESP_LOGI(TAG, "%s", status.c_str());
    if (this->status_sensor_ != nullptr)
      this->status_sensor_->publish_state(status);
  }
  if (new_last && this->last_request_sensor_ != nullptr)
    this->last_request_sensor_->publish_state(last);
}

void NeatoCloud::set_status_(const std::string &s) {
  std::lock_guard<std::mutex> g(this->lock_);
  this->next_status_ = s;
  this->has_status_ = true;
}

void NeatoCloud::note_request_(const std::string &s) {
  ESP_LOGD(TAG, "%s", s.c_str());
  std::lock_guard<std::mutex> g(this->lock_);
  this->next_last_request_ = s;
  this->has_last_request_ = true;
}

esp_err_t NeatoCloud::handle_request_(httpd_req_t *req) {
  return static_cast<NeatoCloud *>(req->user_ctx)->handle_(req);
}

esp_err_t NeatoCloud::handle_(httpd_req_t *req) {
  this->requests_++;
  const char *method = http_method_str(static_cast<http_method>(req->method));
  std::string uri = req->uri;
  if (uri.size() > 160)
    uri.resize(160);
  std::string accept = header(req, "Accept");
  std::string content_type = header(req, "Content-Type", 512);
  std::string serial = robot_serial(req);
  const bool beehive = accept == ACCEPT_BEEHIVE;
  const bool nucleo = accept == ACCEPT_NUCLEO;

  // Read the body. Large bodies go to PSRAM; anything above the limit is refused.
  size_t len = req->content_len;
  if (len > this->max_upload_) {
    this->note_request_(std::string(method) + " " + uri + " refused, " + std::to_string(len) + " bytes");
    return send(req, "413 Payload Too Large", "{}");
  }
  uint8_t *body = nullptr;
  if (len > 0) {
    body = alloc_buffer(len + 1);
    if (body == nullptr)
      return send(req, "500 Internal Server Error", "{}");
    size_t got = 0;
    while (got < len) {
      int r = httpd_req_recv(req, reinterpret_cast<char *>(body) + got, len - got);
      if (r == HTTPD_SOCK_ERR_TIMEOUT)
        continue;
      if (r <= 0) {
        heap_caps_free(body);
        return ESP_FAIL;
      }
      got += r;
    }
    body[len] = 0;
  }

  char summary[256];
  snprintf(summary, sizeof(summary), "%s %s [%s] %u B%s%s", method, uri.c_str(),
           beehive ? "beehive" : nucleo ? "nucleo" : (accept.empty() ? "-" : accept.substr(0, 40).c_str()),
           static_cast<unsigned>(len), serial.empty() ? "" : " från ", serial.c_str());
  this->note_request_(summary);

  esp_err_t result;
  const std::string small = (body != nullptr && len <= MAX_SMALL_BODY) ? std::string(reinterpret_cast<char *>(body), len) : "";

  if (beehive && req->method == HTTP_POST && uri == "/links") {
    // The robot links itself to an account. Nothing to store.
    result = send(req, "200 OK", "{}");
  } else if (beehive && req->method == HTTP_GET && uri.rfind("/persistent_maps", 0) == 0) {
    result = send(req, "200 OK", "[]");
  } else if (beehive && req->method == HTTP_POST && (uri == "/maps/upload_jobs" || uri == "/logs/upload_jobs")) {
    // Hand out a fake S3 presigned POST that points back at us. The robot
    // then POSTs its tar.gz to "/" with these form fields.
    std::string type = uri == "/maps/upload_jobs" ? "maps" : "logs";
    std::string job = json_string(small, "group_id");
    if (!safe_token(job))
      job = std::to_string(static_cast<long>(time(nullptr)));
    std::string host = header(req, "Host");
    if (host.empty())
      host = "beehive.neatocloud.com";
    std::string res = "{\"id\":\"" + job + "\",\"post_url\":\"" + host + "\",\"params\":{\"key\":\"" +
                      (safe_token(serial) ? serial : "robot") + "\",\"AWSAccessKeyId\":\"" + type +
                      "\",\"acl\":\"private\",\"policy\":\"-\",\"signature\":\"" + job +
                      "\",\"Content-Type\":\"application/octet-stream\",\"success_action_status\":\"201\"}}";
    result = send(req, "201 Created", res);
  } else if (beehive && req->method == HTTP_PUT && uri.rfind("/maps/upload_jobs/", 0) == 0) {
    result = send(req, "200 OK", "{}");
  } else if (beehive && req->method == HTTP_PUT && uri.rfind("/logs/upload_jobs/", 0) == 0) {
    result = send(req, "201 Created", "{}");
  } else if (req->method == HTTP_POST && uri == "/" && content_type.rfind("multipart/form-data", 0) == 0 && body != nullptr) {
    result = this->handle_s3_upload_(req, content_type, body, len);
    body = nullptr;  // ownership moved (or freed) by the upload handler
  } else if (body != nullptr && len > 1024) {
    // Something we do not know yet (gen2 may differ). Keep a copy so we can
    // learn the format; the Worker stores it as a raw upload.
    PendingUpload up;
    up.data = body;
    up.size = len;
    up.serial = serial;
    up.job = std::string(method) + " " + uri;
    {
      std::lock_guard<std::mutex> g(this->lock_);
      if (this->pending_.data == nullptr) {
        this->pending_ = up;
        body = nullptr;
      }
    }
    if (body == nullptr)
      xTaskNotifyGive(this->forward_task_handle_);
    result = send(req, nucleo ? "200 OK" : "201 Created", "{}");
  } else {
    result = send(req, nucleo ? "200 OK" : "404 Not Found", "{}");
  }
  if (body != nullptr)
    heap_caps_free(body);
  return result;
}

static const uint8_t *find(const uint8_t *hay, size_t hay_len, const std::string &needle) {
  if (needle.empty() || hay_len < needle.size())
    return nullptr;
  for (size_t i = 0; i + needle.size() <= hay_len; i++)
    if (hay[i] == static_cast<uint8_t>(needle[0]) && memcmp(hay + i, needle.data(), needle.size()) == 0)
      return hay + i;
  return nullptr;
}

esp_err_t NeatoCloud::handle_s3_upload_(httpd_req_t *req, const std::string &content_type, uint8_t *body, size_t len) {
  auto b = content_type.find("boundary=");
  if (b == std::string::npos) {
    heap_caps_free(body);
    return send(req, "400 Bad Request", "{}");
  }
  std::string boundary = content_type.substr(b + 9);
  if (auto semi = boundary.find(';'); semi != std::string::npos)
    boundary.resize(semi);
  if (!boundary.empty() && boundary.front() == '"')
    boundary = boundary.substr(1, boundary.size() - 2);
  const std::string delim = "--" + boundary;

  std::string key, type, job;
  const uint8_t *file = nullptr;
  size_t file_len = 0;
  const uint8_t *end = body + len;
  const uint8_t *part = find(body, len, delim);
  while (part != nullptr) {
    const uint8_t *headers = part + delim.size();
    if (headers + 2 > end || (headers[0] == '-' && headers[1] == '-'))
      break;
    const uint8_t *hdr_end = find(headers, end - headers, "\r\n\r\n");
    if (hdr_end == nullptr)
      break;
    std::string hdrs(reinterpret_cast<const char *>(headers), hdr_end - headers);
    const uint8_t *content = hdr_end + 4;
    const uint8_t *next = find(content, end - content, "\r\n" + delim);
    if (next == nullptr)
      break;
    size_t clen = next - content;
    auto n = hdrs.find("name=\"");
    std::string name = n == std::string::npos ? "" : hdrs.substr(n + 6, hdrs.find('"', n + 6) - n - 6);
    if (hdrs.find("filename=\"") != std::string::npos) {
      file = content;
      file_len = clen;
    } else {
      std::string value(reinterpret_cast<const char *>(content), std::min<size_t>(clen, 128));
      if (name == "key") key = value;
      else if (name == "AWSAccessKeyId") type = value;
      else if (name == "signature") job = value;
    }
    part = next + 2;
  }

  if (file == nullptr || file_len == 0) {
    heap_caps_free(body);
    return send(req, "400 Bad Request", "{}");
  }
  if (type == "logs") {
    // Logs are not interesting for maps; accept and drop.
    heap_caps_free(body);
    return send(req, "201 Created", "");
  }

  // Keep only the file: move it to the front of the buffer we already own.
  memmove(body, file, file_len);
  PendingUpload up;
  up.data = body;
  up.size = file_len;
  up.serial = safe_token(key) ? key : "";
  up.job = safe_token(job) ? job : "";
  up.is_map = true;
  bool queued = false;
  {
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->pending_.data == nullptr) {
      this->pending_ = up;
      queued = true;
    }
  }
  if (!queued) {
    heap_caps_free(body);
    return send(req, "503 Service Unavailable", "");
  }
  this->set_status_("Tog emot en karta, skickar vidare");
  xTaskNotifyGive(this->forward_task_handle_);
  return send(req, "201 Created", "");
}

static std::string json_escape(const std::string &s) {
  std::string out;
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char>(c); }
    else if (c < 0x20) out += ' ';
    else out += static_cast<char>(c);
  }
  return out;
}

void NeatoCloud::send_event(const std::string &type, const std::string &code, const std::string &text, int value,
                            bool test) {
  std::string json = "{\"type\":\"" + json_escape(type) + "\"";
  if (!code.empty())
    json += ",\"code\":\"" + json_escape(code) + "\"";
  if (!text.empty())
    json += ",\"text\":\"" + json_escape(text.substr(0, 120)) + "\"";
  if (value >= 0)
    json += std::string(",\"") + (type == "low_battery" ? "percent" : "minutes") + "\":" + std::to_string(value);
  json += "}";
  ESP_LOGI(TAG, "Event: %s", json.c_str());
  {
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->events_.size() >= 8)
      this->events_.pop_front();
    this->events_.emplace_back(json, test);
  }
  if (this->forward_task_handle_ != nullptr)
    xTaskNotifyGive(this->forward_task_handle_);
}

bool NeatoCloud::post_json_(const std::string &json, bool test) {
  esp_http_client_config_t cfg{};
  cfg.url = this->event_url_.c_str();
  cfg.method = HTTP_METHOD_POST;
  cfg.timeout_ms = 15000;
  cfg.crt_bundle_attach = esp_crt_bundle_attach;
  esp_http_client_handle_t client = esp_http_client_init(&cfg);
  if (client == nullptr)
    return false;
  std::string auth = "Bearer " + this->device_token_;
  esp_http_client_set_header(client, "Authorization", auth.c_str());
  esp_http_client_set_header(client, "Content-Type", "application/json");
  if (test)
    esp_http_client_set_header(client, "X-Test", "1");  // the Worker sends it to the test topic
  esp_http_client_set_post_field(client, json.data(), json.size());
  esp_err_t err = esp_http_client_perform(client);
  int status = esp_http_client_get_status_code(client);
  esp_http_client_cleanup(client);
  if (err != ESP_OK || status < 200 || status >= 300) {
    ESP_LOGW(TAG, "Event failed: %s, HTTP %d", esp_err_to_name(err), status);
    return false;
  }
  return true;
}

void NeatoCloud::forward_task_(void *arg) {
  auto *self = static_cast<NeatoCloud *>(arg);
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    PendingUpload up;
    {
      std::lock_guard<std::mutex> g(self->lock_);
      up = self->pending_;
      self->pending_ = PendingUpload{};
    }
    // Small notification events first: they are what people are waiting for.
    for (;;) {
      std::pair<std::string, bool> ev;
      {
        std::lock_guard<std::mutex> g(self->lock_);
        if (self->events_.empty())
          break;
        ev = self->events_.front();
        self->events_.pop_front();
      }
      for (int attempt = 0; attempt < 3 && !self->post_json_(ev.first, ev.second); attempt++)
        vTaskDelay(pdMS_TO_TICKS(3000 * (attempt + 1)));
    }
    if (up.data == nullptr)
      continue;
    bool ok = false;
    for (int attempt = 0; attempt < 3 && !ok; attempt++) {
      if (attempt > 0)
        vTaskDelay(pdMS_TO_TICKS(5000 * attempt));
      ok = self->forward_(up);
    }
    heap_caps_free(up.data);
    if (up.is_map) {
      if (ok) {
        self->maps_forwarded_++;
        time_t now = time(nullptr);
        struct tm t;
        localtime_r(&now, &t);
        char buf[48];
        if (now > 1700000000)
          strftime(buf, sizeof(buf), "Karta skickad %H:%M", &t);
        else
          snprintf(buf, sizeof(buf), "Karta skickad");
        self->set_status_(buf);
      } else {
        self->set_status_("Kunde inte skicka kartan");
      }
    }
  }
}

bool NeatoCloud::forward_(const PendingUpload &up) {
  esp_http_client_config_t cfg{};
  cfg.url = this->upload_url_.c_str();
  cfg.method = HTTP_METHOD_POST;
  cfg.timeout_ms = 20000;
  cfg.crt_bundle_attach = esp_crt_bundle_attach;
  cfg.buffer_size_tx = 1024;
  esp_http_client_handle_t client = esp_http_client_init(&cfg);
  if (client == nullptr)
    return false;
  std::string auth = "Bearer " + this->device_token_;
  esp_http_client_set_header(client, "Authorization", auth.c_str());
  esp_http_client_set_header(client, "Content-Type", "application/octet-stream");
  if (!up.serial.empty())
    esp_http_client_set_header(client, "X-Neato-Serial", up.serial.c_str());
  if (!up.job.empty())
    esp_http_client_set_header(client, "X-Neato-Job", up.job.c_str());
  esp_http_client_set_post_field(client, reinterpret_cast<const char *>(up.data), up.size);
  esp_err_t err = esp_http_client_perform(client);
  int status = esp_http_client_get_status_code(client);
  esp_http_client_cleanup(client);
  if (err != ESP_OK || status < 200 || status >= 300) {
    ESP_LOGW(TAG, "Forwarding %u bytes failed: %s, HTTP %d", static_cast<unsigned>(up.size), esp_err_to_name(err), status);
    return false;
  }
  ESP_LOGI(TAG, "Forwarded %u bytes (HTTP %d)", static_cast<unsigned>(up.size), status);
  return true;
}

void NeatoCloud::dump_config() {
  ESP_LOGCONFIG(TAG, "Neato cloud (local):");
  ESP_LOGCONFIG(TAG, "  HTTPS port: %u", this->port_);
  ESP_LOGCONFIG(TAG, "  Forward to: %s", this->upload_url_.c_str());
  ESP_LOGCONFIG(TAG, "  Events to: %s", this->event_url_.c_str());
  ESP_LOGCONFIG(TAG, "  Max upload: %u bytes", static_cast<unsigned>(this->max_upload_));
}

}  // namespace esphome::neato_cloud
