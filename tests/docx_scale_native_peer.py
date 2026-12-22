"""Test-only process for the scale converter; never an admitted sandbox launcher."""

import sys
from unittest.mock import patch

from worker.docx_scale_peer import scale_reply

if __name__ == "__main__":
    with patch("worker.docx_scale_peer.native_inventory"):
        sys.stdout.buffer.write(scale_reply(sys.stdin.buffer, sys.argv[1], int(sys.argv[2])))
