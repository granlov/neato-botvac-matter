"""Neato Botvac as a native Matter Robotic Vacuum Cleaner (device type 0x0074).

Builds on esphome-matter, which creates the endpoint and the cluster shells.
This component attaches the server-side logic that esp-matter leaves to the
application: ModeBase instances for RVC Run Mode and RVC Clean Mode, and an
RVC Operational State instance. Matter commands become ESPHome triggers, and
ESPHome actions report the robot's state back to Matter.
"""

import esphome.codegen as cg
import esphome.config_validation as cv
from esphome import automation
from esphome.components.esp32 import add_idf_sdkconfig_option
from esphome.const import CONF_ID

DEPENDENCIES = ["matter"]
CODEOWNERS = []

CONF_ENDPOINT = "endpoint"
CONF_ON_START = "on_start"
CONF_ON_STOP = "on_stop"
CONF_ON_PAUSE = "on_pause"
CONF_ON_RESUME = "on_resume"
CONF_ON_GO_HOME = "on_go_home"
CONF_ON_CLEAN_MODE = "on_clean_mode"
CONF_ON_IDENTIFY = "on_identify"
CONF_STATE = "state"
CONF_ERROR = "error"
CONF_MODE = "mode"

neato_matter_ns = cg.esphome_ns.namespace("neato_matter")
NeatoMatter = neato_matter_ns.class_("NeatoMatter", cg.Component)
SetStateAction = neato_matter_ns.class_("SetStateAction", automation.Action)
ReportErrorAction = neato_matter_ns.class_("ReportErrorAction", automation.Action)
SetCleanModeAction = neato_matter_ns.class_("SetCleanModeAction", automation.Action)
SetBatteryAction = neato_matter_ns.class_("SetBatteryAction", automation.Action)

RvcState = neato_matter_ns.enum("RvcState", is_class=True)
STATES = {
    "stopped": RvcState.STOPPED,
    "running": RvcState.RUNNING,
    "paused": RvcState.PAUSED,
    "error": RvcState.ERROR,
    "seeking_charger": RvcState.SEEKING_CHARGER,
    "charging": RvcState.CHARGING,
    "docked": RvcState.DOCKED,
}

RvcError = neato_matter_ns.enum("RvcError", is_class=True)
ERRORS = {
    "none": RvcError.NONE,
    "unable_to_start": RvcError.UNABLE_TO_START,
    "unable_to_complete": RvcError.UNABLE_TO_COMPLETE,
    "failed_to_find_dock": RvcError.FAILED_TO_FIND_DOCK,
    "stuck": RvcError.STUCK,
    "dust_bin_missing": RvcError.DUST_BIN_MISSING,
    "dust_bin_full": RvcError.DUST_BIN_FULL,
}

CleanMode = neato_matter_ns.enum("CleanMode", is_class=True)
CLEAN_MODES = {"eco": CleanMode.ECO, "turbo": CleanMode.TURBO}

MatterComponent = cg.esphome_ns.namespace("matter").class_("MatterComponent")
CONF_MATTER_ID = "matter_id"

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(NeatoMatter),
        cv.GenerateID(CONF_MATTER_ID): cv.use_id(MatterComponent),
        cv.Optional(CONF_ENDPOINT, default=1): cv.int_range(min=1, max=0xFFFE),
        cv.Optional(CONF_ON_START): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_STOP): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_PAUSE): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_RESUME): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_GO_HOME): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_CLEAN_MODE): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_IDENTIFY): automation.validate_automation(single=True),
    }
).extend(cv.COMPONENT_SCHEMA)

_SIMPLE_TRIGGERS = {
    CONF_ON_START: "get_start_trigger",
    CONF_ON_STOP: "get_stop_trigger",
    CONF_ON_PAUSE: "get_pause_trigger",
    CONF_ON_RESUME: "get_resume_trigger",
    CONF_ON_GO_HOME: "get_go_home_trigger",
    CONF_ON_IDENTIFY: "get_identify_trigger",
}


async def to_code(config):
    # esp-matter only builds the OperationalState::Instance glue
    # (data_model_provider/clusters/operational_state) when the generic
    # Operational State cluster is enabled, and esphome-matter switches that
    # flag off because no endpoint uses that exact cluster. RVC Operational
    # State needs the same glue, so force it on. Await the matter component
    # first so this runs after it has written its cluster flags.
    await cg.get_variable(config[CONF_MATTER_ID])
    add_idf_sdkconfig_option("CONFIG_SUPPORT_OPERATIONAL_STATE_CLUSTER", True)

    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    cg.add(var.set_endpoint(config[CONF_ENDPOINT]))
    for key, getter in _SIMPLE_TRIGGERS.items():
        if key in config:
            await automation.build_automation(
                getattr(var, getter)(), [], config[key]
            )
    if CONF_ON_CLEAN_MODE in config:
        # The trigger passes "eco" or "turbo" as `mode`.
        await automation.build_automation(
            var.get_clean_mode_trigger(),
            [(cg.std_string, "mode")],
            config[CONF_ON_CLEAN_MODE],
        )


@automation.register_action(
    "neato_matter.set_state",
    SetStateAction,
    cv.Schema(
        {
            cv.GenerateID(): cv.use_id(NeatoMatter),
            cv.Required(CONF_STATE): cv.enum(STATES, lower=True),
        }
    ),
)
async def set_state_to_code(config, action_id, template_arg, args):
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    cg.add(var.set_state(config[CONF_STATE]))
    return var


@automation.register_action(
    "neato_matter.report_error",
    ReportErrorAction,
    cv.Schema(
        {
            cv.GenerateID(): cv.use_id(NeatoMatter),
            cv.Required(CONF_ERROR): cv.enum(ERRORS, lower=True),
        }
    ),
)
async def report_error_to_code(config, action_id, template_arg, args):
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    cg.add(var.set_error(config[CONF_ERROR]))
    return var


@automation.register_action(
    "neato_matter.set_clean_mode",
    SetCleanModeAction,
    cv.Schema(
        {
            cv.GenerateID(): cv.use_id(NeatoMatter),
            cv.Required(CONF_MODE): cv.enum(CLEAN_MODES, lower=True),
        }
    ),
)
async def set_clean_mode_to_code(config, action_id, template_arg, args):
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    cg.add(var.set_mode(config[CONF_MODE]))
    return var


CONF_PERCENT = "percent"
CONF_CHARGING = "charging"
CONF_EXTERNAL_POWER = "external_power"


@automation.register_action(
    "neato_matter.set_battery",
    SetBatteryAction,
    cv.Schema(
        {
            cv.GenerateID(): cv.use_id(NeatoMatter),
            cv.Required(CONF_PERCENT): cv.templatable(cv.float_),
            cv.Optional(CONF_CHARGING, default=False): cv.templatable(cv.boolean),
            cv.Optional(CONF_EXTERNAL_POWER, default=False): cv.templatable(cv.boolean),
        }
    ),
)
async def set_battery_to_code(config, action_id, template_arg, args):
    parent = await cg.get_variable(config[CONF_ID])
    var = cg.new_Pvariable(action_id, template_arg, parent)
    cg.add(var.set_percent(await cg.templatable(config[CONF_PERCENT], args, float)))
    cg.add(var.set_charging(await cg.templatable(config[CONF_CHARGING], args, bool)))
    cg.add(var.set_external_power(await cg.templatable(config[CONF_EXTERNAL_POWER], args, bool)))
    return var
