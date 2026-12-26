import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import web_server_base
from esphome.components.web_server_base import CONF_WEB_SERVER_BASE_ID
from esphome.const import CONF_ID
from esphome.core import CORE

AUTO_LOAD = ["web_server_base"]
DEPENDENCIES = ["network"]

neato_page_ns = cg.esphome_ns.namespace("neato_page")
NeatoPage = neato_page_ns.class_("NeatoPage", cg.Component)

CONF_PATH = "path"
CONF_FILE = "file"

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(NeatoPage),
        cv.GenerateID(CONF_WEB_SERVER_BASE_ID): cv.use_id(
            web_server_base.WebServerBase
        ),
        cv.Optional(CONF_PATH, default="/manuell"): cv.string_strict,
        cv.Required(CONF_FILE): cv.string,
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    paren = await cg.get_variable(config[CONF_WEB_SERVER_BASE_ID])
    var = cg.new_Pvariable(config[CONF_ID], paren)
    await cg.register_component(var, config)

    with open(CORE.relative_config_path(config[CONF_FILE]), encoding="utf-8") as f:
        html = f.read()

    cg.add(var.set_path(config[CONF_PATH]))
    cg.add(var.set_html(html))
