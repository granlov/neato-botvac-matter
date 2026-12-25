# Issue till DavidvtWout/esphome-matter (utkast, inte postat)

**Titel:** robotic_vacuum_cleaner works in Apple Home (with delegates): 3 findings

**Text:**

I got a `robotic_vacuum_cleaner` endpoint working in Apple Home (iOS 27.3.1, Apple TV hub) on an ESP32-S3, driving an old Neato over UART. Start, pause, return, clean modes, battery and error notifications work. Thanks for esphome-matter!

Three things I had to work around, in case they help:

1. **RVC Operational State doesn't link.** esp-matter's `utils/cluster_select/cluster_dir.cmake` only adds `data_model_provider/clusters/operational_state` (where `OperationalState::Instance` lives) when `CONFIG_SUPPORT_OPERATIONAL_STATE_CLUSTER` is set, not for the RVC/oven variants (same in espressif/esp-matter main). esphome-matter turns that flag off when no endpoint uses the generic cluster, so `RvcOperationalState::Instance` fails to link. Workaround: force the flag on.
2. **Identify doesn't reach `on_attribute`.** An `on_attribute: identify.identify_time` automation never ran when I pressed "Play sound" in Apple Home. Registering `esp_matter::identification::set_callback(...)` gets the START callback fine. An `on_identify` trigger would be nice.
3. **RVC clusters need delegates.** I create `ModeBase::Instance` (Run Mode, Clean Mode) and `RvcOperationalState::Instance` after `esp_matter::start()` in an external component, and add `BatPercentRemaining` to Power Source for the battery to show.

Code: https://github.com/granlov/neato-botvac-matter/tree/hem/components/neato_matter

Happy to turn this into a PR with generic RVC support if you're interested.
