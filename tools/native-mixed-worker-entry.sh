set -euo pipefail
[[ "$#" = 1 || ( "$#" = 2 && ( "$2" = candidate-v6 || "$2" = candidate-v8 || "$2" = perf-storage-01 ) ) ]]
[[ "$1" =~ ^/tmp/okp-markdown-pilot-[A-Za-z0-9]+$ ]]
payload="${BASH_SOURCE[0]%/*}/.."
# The package owns this fixed entry; no child can read IPC before enrollment.
printf '0\n' > /writer.procs
exec "$payload/runtime/node" "$payload/tools/native-mixed-maintenance-worker.mjs" "$@"
