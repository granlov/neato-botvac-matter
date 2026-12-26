#pragma once
// Serverar en inbyggd HTML-sida direkt från ESP:n på en egen sökväg
// (t.ex. /manuell). Sidan pratar sedan med robotens vanliga web_server-
// endpoints på samma ursprung, så ingen separat server och inga CORS-problem.
#include "esphome/core/component.h"
#include "esphome/core/string_ref.h"
#include "esphome/components/web_server_base/web_server_base.h"

#include <string>

namespace esphome {
namespace neato_page {

class NeatoPage : public Component, public AsyncWebHandler {
 public:
  explicit NeatoPage(web_server_base::WebServerBase *base) : base_(base) {}

  void set_path(const std::string &path) { this->path_ = path; }
  void set_html(const std::string &html) { this->html_ = html; }

  void setup() override { this->base_->add_handler(this); }
  // Efter att web_server har satts upp, men ordningen spelar ingen roll:
  // add_handler skapar servern själv om den inte finns än.
  float get_setup_priority() const override { return setup_priority::WIFI; }

  bool canHandle(AsyncWebServerRequest *request) const override {
    if (request->method() != HTTP_GET)
      return false;
    char url_buf[AsyncWebServerRequest::URL_BUF_SIZE];
    StringRef url = request->url_to(url_buf);
    return url == this->path_;
  }

  void handleRequest(AsyncWebServerRequest *request) override {
    request->send(200, "text/html; charset=utf-8", this->html_.c_str());
  }

  bool isRequestHandlerTrivial() const override { return true; }

 protected:
  web_server_base::WebServerBase *base_;
  std::string path_{"/manuell"};
  std::string html_;
};

}  // namespace neato_page
}  // namespace esphome
