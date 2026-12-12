#!/bin/bash
# Sourced only during signed Ubuntu hosted image provisioning.
cat > /tmp/pins <<'PINS'
python3.12 3.12.3-1ubuntu0.18
python3.12-minimal 3.12.3-1ubuntu0.18
libpython3.12-minimal 3.12.3-1ubuntu0.18
libpython3.12-stdlib 3.12.3-1ubuntu0.18
libexpat1 2.6.1-2ubuntu0.9
zlib1g 1:1.3.dfsg-3.1ubuntu2.3
libssl3t64 3.0.13-0ubuntu3.18
libbz2-1.0 1.0.8-5.1ubuntu0.1
liblzma5 5.6.1+really5.4.5-1ubuntu0.4
libc6 2.39-0ubuntu8.13
PINS
# Minimal Ubuntu images exclude documentation; restore the complete
# exact pinned packages rather than suppress missing-file verification.
mapfile -t pinned < <(awk '{print $1 "=" $2}' /tmp/pins)
test "${#pinned[@]}" = 10
apt-get "${opts[@]}" -o 'Dpkg::Options::=--path-include=/*' install --reinstall --yes --no-remove --no-install-recommends "${pinned[@]}"
while read -r owner wanted; do
  installed=$(dpkg-query -W -f='${Version}' "$owner")
  candidate=$(apt-cache "${opts[@]}" policy "$owner" | awk '/Candidate:/ {print $2}')
  printf 'Checking package %s installed=%s candidate=%s required=%s\n' "$owner" "$installed" "$candidate" "$wanted"
  test "$installed" = "$wanted"
  test "$candidate" = "$wanted"
  apt-cache "${opts[@]}" madison "$owner" | awk -F '|' -v wanted="$wanted" '
    {gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2)}
    $2 == wanted && $3 ~ /http:\/\/(archive|security)\.ubuntu\.com\/ubuntu/ { found=1 }
    END { exit !found }'
  verification=$(dpkg -V "$owner")
  printf 'Package verification %s: %s\n' "$owner" "${verification:-clean}"
  test -z "$verification"
  test -s "/usr/share/doc/$owner/copyright"
  printf 'Pinned signed package %s %s\n' "$owner" "$installed"
  sha256sum "/usr/share/doc/$owner/copyright"
done < /tmp/pins
/usr/bin/python3.12 -I - <<'PY'
import dataclasses, hashlib, json, pathlib, resource, struct, sys, typing, zipfile, zlib, xml.etree.ElementTree
assert {"pyexpat", "_elementtree", "zlib"} <= set(sys.builtin_module_names)
paths = {line.split()[-1] for line in pathlib.Path("/proc/self/maps").read_text().splitlines()
         if line.split()[-1].startswith("/") and (".so" in line.split()[-1] or "python3.12" in line.split()[-1])}
pathlib.Path("/tmp/loaded").write_text("\n".join(sorted(paths)) + "\n")
PY
: > /opt/docx-native.sha256
while IFS= read -r path; do
  if ! owner=$(dpkg-query -S "$path" 2>/dev/null); then
    owner=$(dpkg-query -S "${path#/usr}" 2>/dev/null)
  fi
  owner=$(printf '%s\n' "$owner" | sed 's/: .*//;s/:amd64$//' | sort -u)
  test "$(printf '%s\n' "$owner" | wc -l)" = 1
  grep -q "^$owner " /tmp/pins
  sha256sum "$path" | tee -a /opt/docx-native.sha256
done < /tmp/loaded
rm -f /tmp/pins /tmp/loaded
