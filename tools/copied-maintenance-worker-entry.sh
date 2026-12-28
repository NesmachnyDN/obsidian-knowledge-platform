set -euo pipefail
[[ "$#" = 0 ]]
payload="${BASH_SOURCE[0]%/*}/.."
# Enroll this exact process before the fixed worker can read a frame.
printf '0\n' > /writer.procs
exec "$payload/runtime/node" "$payload/tools/copied-maintenance-worker.mjs"
