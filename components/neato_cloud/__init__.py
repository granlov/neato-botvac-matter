"""The robot's cloud, on the ESP32.

Neato robots upload their own map (FloorMap.png, RunMap.png, manifest.json
in a tar.gz) to Neato's cloud after each cleaning. With a local DNS override
(*.neatocloud.com -> this ESP32) the robot talks to this component instead.
It answers the few Beehive calls an upload needs, receives the file and
forwards it untouched to the Cloudflare Worker, which draws the map, keeps
history and sends the notification.

Everything the robot sends is also logged, so we can learn what gen2 robots
actually do.
"""

from pathlib import Path

from esphome import automation
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import text_sensor
from esphome.components.esp32 import (
    add_idf_sdkconfig_option,
    include_builtin_idf_component,
    request_http_client,
    request_tls,
    require_certificate_bundle,
    require_mbedtls_tls_server,
)
from esphome.const import CONF_ID, CONF_PORT
from esphome.core import CORE

AUTO_LOAD = ["text_sensor"]
CODEOWNERS = []

CONF_UPLOAD_URL = "upload_url"
CONF_EVENT_URL = "event_url"
CONF_DEVICE_TOKEN = "device_token"
CONF_CERTIFICATE = "certificate"
CONF_PRIVATE_KEY = "private_key"
CONF_STATUS = "status"
CONF_LAST_REQUEST = "last_request"
CONF_MAX_UPLOAD = "max_upload_size"
CONF_FORWARD_TO = "forward_to"

neato_cloud_ns = cg.esphome_ns.namespace("neato_cloud")
NeatoCloud = neato_cloud_ns.class_("NeatoCloud", cg.Component)
SendEventAction = neato_cloud_ns.class_("SendEventAction", automation.Action)


def _pem_file(kind: str):
    def validate(value):
        value = cv.string(value)
        path = Path(CORE.relative_config_path(value))
        if not path.is_file():
            raise cv.Invalid(f"{kind} not found: {path}. Run hem/tools/make_cert.sh first.")
        text = path.read_text()
        if "-----BEGIN" not in text:
            raise cv.Invalid(f"{path} is not a PEM file")
        return text

    return validate


CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(NeatoCloud),
        cv.Required(CONF_UPLOAD_URL): cv.url,
        cv.Optional(CONF_EVENT_URL): cv.url,
        cv.Required(CONF_DEVICE_TOKEN): cv.string_strict,
        cv.Required(CONF_CERTIFICATE): _pem_file("certificate"),
        cv.Required(CONF_PRIVATE_KEY): _pem_file("private key"),
        cv.Optional(CONF_PORT, default=443): cv.port,
        cv.Optional(CONF_MAX_UPLOAD, default=4 * 1024 * 1024): cv.int_range(min=64 * 1024, max=8 * 1024 * 1024),
        # Test only: pass the raw TCP stream on to host:port.
        cv.Optional(CONF_FORWARD_TO): cv.string_strict,
        cv.Optional(CONF_STATUS): text_sensor.text_sensor_schema(icon="mdi:map-outline"),
        cv.Optional(CONF_LAST_REQUEST): text_sensor.text_sensor_schema(icon="mdi:cloud-arrow-up-outline", entity_category="diagnostic"),
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    include_builtin_idf_component("esp_http_server")
    include_builtin_idf_component("esp_https_server")
    add_idf_sdkconfig_option("CONFIG_ESP_HTTPS_SERVER_ENABLE", True)
    add_idf_sdkconfig_option("CONFIG_ESP_HTTPS_SERVER_EVENTS", True)
    require_mbedtls_tls_server()
    request_tls()
    request_http_client()
    require_certificate_bundle()

    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    cg.add(var.set_upload_url(config[CONF_UPLOAD_URL]))
    event_url = config.get(CONF_EVENT_URL) or config[CONF_UPLOAD_URL].rsplit("/", 1)[0] + "/event"
    cg.add(var.set_event_url(event_url))
    cg.add(var.set_device_token(config[CONF_DEVICE_TOKEN]))
    cg.add(var.set_certificate(config[CONF_CERTIFICATE]))
    cg.add(var.set_private_key(config[CONF_PRIVATE_KEY]))
    cg.add(var.set_port(config[CONF_PORT]))
    cg.add(var.set_max_upload(config[CONF_MAX_UPLOAD]))
    if CONF_FORWARD_TO in config:
        host, _, port = config[CONF_FORWARD_TO].partition(":")
        cg.add(var.set_forward_to(host, int(port or 443)))
    if CONF_STATUS in config:
        cg.add(var.set_status_sensor(await text_sensor.new_text_sensor(config[CONF_STATUS])))
    if CONF_LAST_REQUEST in config:
        cg.add(var.set_last_request_sensor(await text_sensor.new_text_sensor(config[CONF_LAST_REQUEST])))


@automation.register_action(
    "neato_cloud.send_event",
    SendEventAction,
    cv.Schema(
        {
            cv.GenerateID(): cv.use_id(NeatoCloud),
            cv.Required("type"): cv.templatable(cv.one_of("error", "low_battery", "done", "session", lower=True)),
            cv.Optional("code"): cv.templatable(cv.string),
            cv.Optional("text"): cv.templatable(cv.string),
            cv.Optional("value"): cv.templatable(cv.int_),
            # Send to the Worker's test topic instead of the family's.
            cv.Optional("test", default=False): cv.boolean,
        }
    ),
)
async def send_event_to_code(config, action_id, template_arg, args):
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    cg.add(var.set_type(await cg.templatable(config["type"], args, cg.std_string)))
    if "code" in config:
        cg.add(var.set_code(await cg.templatable(config["code"], args, cg.std_string)))
    if "text" in config:
        cg.add(var.set_text(await cg.templatable(config["text"], args, cg.std_string)))
    if "value" in config:
        cg.add(var.set_value(await cg.templatable(config["value"], args, int)))
    cg.add(var.set_test(config["test"]))
    return var
