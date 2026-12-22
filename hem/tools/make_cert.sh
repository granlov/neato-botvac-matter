#!/bin/sh
# Skapar certifikatet som ESP32:n visar upp när roboten tror att den pratar med
# Neatos moln (*.neatocloud.com). Nyckeln stannar lokalt och checkas aldrig in.
#   hem/tools/make_cert.sh            -> config/hem/certs/neatocloud.{crt,key}
set -eu
dir="$(dirname "$0")/../../config/hem/certs"
mkdir -p "$dir"
chmod 700 "$dir"
if [ -f "$dir/neatocloud.key" ]; then
  echo "Finns redan: $dir/neatocloud.crt"
  exit 0
fi
umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 7300 \
  -keyout "$dir/neatocloud.key" -out "$dir/neatocloud.crt" \
  -subj "/CN=*.neatocloud.com" \
  -addext "subjectAltName=DNS:*.neatocloud.com,DNS:neatocloud.com,DNS:beehive.neatocloud.com,DNS:nucleo.neatocloud.com" \
  2>/dev/null
echo "Skapade $dir/neatocloud.crt"
