# Kommentar till vacuula/installer #33 (utkast, inte postad)

**Text:**

Happy to test the gen2 beta when it's ready. I have a Botvac Connected (905-0249, fw 2.2.0) with an ESP32 on its serial debug port, so I can run commands and read the robot's replies and errors remotely.

One thing I measured that might save you time: with the cloud hostnames redirected locally, the robot connects over TLS 1.0 but only trusts Neato's CA (our own cert gives `TLSV1_ALERT_UNKNOWN_CA`). So the cert swap inside the robot is the crux.

Just say what would help.
