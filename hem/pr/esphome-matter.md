# Issue till DavidvtWout/esphome-matter (utkast, inte postat)

**Titel:** robotic_vacuum_cleaner works in Apple Home (with delegates): 3 findings

**Text:**

I got a `robotic_vacuum_cleaner` endpoint working in Apple Home (iOS 27, Apple TV hub) on an ESP32-S3, driving an old Neato over UART. Start, pause, return to dock, clean modes, battery and error notifications all work. Thanks for esphome-matter!

Three things I had to work around, in case they help:

1. **RVC Operational State doesn't link.** esphome-matter switches `CONFIG_SUPPORT_OPERATIONAL_STATE_CLUSTER` off when no endpoint uses the generic cluster, but esp-matter only builds the `OperationalState::Instance` glue (`data_model_provider/clusters/operational_state`) under that flag, and `RvcOperationalState::Instance` needs it. Workaround: force the flag on.
2. **Identify never reaches ESPHome.** The node is created without an identification callback, so Apple Home's "Play sound" does nothing. Workaround: `esp_matter::identification::set_callback(...)`. An `on_identify` trigger would be nice.
3. **RVC clusters need delegates.** I create `ModeBase::Instance` (Run Mode, Clean Mode) and `RvcOperationalState::Instance` after `esp_matter::start()` in an external component, and add `BatPercentRemaining` to Power Source for the battery to show.

Code: https://github.com/granlov/neato-botvac-matter/tree/hem/components/neato_matter

Happy to turn this into a PR with generic RVC support if you're interested.
