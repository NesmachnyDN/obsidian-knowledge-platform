"""Test the product peer without invoking a native parser or changing limits."""

import hashlib
import io
import json
import os
import resource
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from worker import native_peer, pdf_batched
from worker.native_runtime import native_inventory


class NativePeerTest(unittest.TestCase):
    def test_sealed_payload_imports_both_profiles_and_v1_is_independent(self) -> None:
        root = Path(__file__).resolve().parents[1]
        members = (root / "tools/pilot-payload.files").read_text().splitlines()
        with tempfile.TemporaryDirectory() as directory:
            payload = Path(directory)
            for name in members:
                if name.startswith("worker/"):
                    target = payload / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(root / name, target)
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-E",
                    "-S",
                    "-c",
                    "import worker.native_peer, worker.pdf_batched, worker.pdf_batched_wire, worker.docx_scale_peer",
                ],
                cwd=payload,
                env={},
                check=True,
            )
            self.assertLessEqual(
                sum(
                    (payload / name).stat().st_size
                    for name in members
                    if name.startswith("worker/")
                ),
                1024**2,
            )
            for name in (
                "pdf_batched.py",
                "pdf_batched_wire.py",
                "docx_scale.py",
                "docx_scale_package.py",
                "docx_scale_peer.py",
            ):
                candidate = payload / "worker" / name
                self.assertTrue(candidate.is_file())
                candidate.unlink()
            subprocess.run(
                [sys.executable, "-B", "-E", "-S", "-c", "import worker.native_peer"],
                cwd=payload,
                env={},
                check=True,
            )

    def test_bounds_and_format_before_conversion(self) -> None:
        for kind, raw in (("bad", b"x"), ("pdf", b""), ("docx", b"x" * 65537)):
            with self.assertRaisesRegex(ValueError, "native-input"):
                native_peer.convert(kind, raw)

    def test_fixed_adapters_and_json_reply(self) -> None:
        with patch(
            "worker.native_peer.pdf_native.extract", return_value={"revision": "pdf"}
        ) as pdf:
            self.assertEqual(json.loads(native_peer.convert("pdf", b"x")), {"revision": "pdf"})
            self.assertEqual(pdf.call_count, 1)
        with (
            patch(
                "worker.native_peer.docx_native.extract", return_value={"revision": "docx"}
            ) as docx,
            patch("worker.native_peer.native_inventory") as inventory,
        ):
            self.assertEqual(json.loads(native_peer.convert("docx", b"x")), {"revision": "docx"})
            self.assertEqual(docx.call_count, 1)
            self.assertEqual(inventory.call_count, 2)

    def test_reply_bound_and_no_unqualified_host(self) -> None:
        with (
            patch("worker.native_peer.pdf_native.extract", return_value={"text": "x" * 1048576}),
            self.assertRaisesRegex(ValueError, "native-output"),
        ):
            native_peer.convert("pdf", b"x")
        with (
            patch("worker.native_peer.os.getuid", return_value=0),
            self.assertRaisesRegex(ValueError, "native-uid"),
        ):
            native_peer.sandbox()

    def test_inventory_actual_maps_and_mismatch(self) -> None:
        maps = (
            "0-1 r-xp 0 00:00 0 /lib/liba.so\n"
            "1-2 r-xp 0 00:00 0 /usr/bin/python3.12\n"
            "2-3 rw-p 0 00:00 0 [heap]\n"
            "3-4 r-xp 0 00:00 0 /unrelated/file\n"
        )
        manifest = "abc /lib/liba.so\ndef /usr/bin/python3.12\n"
        with patch.object(Path, "read_text", side_effect=[maps, manifest]):
            native_inventory()
        for changed in (
            maps + "4-5 r-xp 0 00:00 0 /lib/unqualified.so\n",
            maps.replace("/lib/liba.so", "/unrelated/file"),
        ):
            with (
                patch.object(Path, "read_text", side_effect=[changed, manifest]),
                self.assertRaisesRegex(ValueError, "unqualified-native-closure"),
            ):
                native_inventory()

    def test_sandbox_accepts_only_exact_mocked_coordinates(self) -> None:
        readonly = SimpleNamespace(f_flag=os.ST_RDONLY)
        scratch = SimpleNamespace(f_flag=0, f_blocks=1, f_frsize=4096)
        with (
            patch("worker.native_peer.os.getuid", return_value=65532),
            patch("worker.native_peer.os.getgid", return_value=65532) as gid,
            patch.object(Path, "cwd", return_value=Path("/src")) as cwd,
            patch("worker.native_peer.socket.if_nameindex", return_value=[(1, "lo")]) as net,
            patch(
                "worker.native_peer.os.statvfs",
                side_effect=lambda p: scratch if p in ("/tmp", "/scratch") else readonly,
            ),
            patch("worker.native_peer.source_mount") as source,
            patch.object(Path, "iterdir", return_value=[]) as entries,
            patch.object(Path, "exists", return_value=False) as exists,
            patch.object(Path, "read_text", return_value="CapEff:\t0000000000000000") as status,
        ):
            native_peer.sandbox()
            source.assert_called_once_with()
            for mock, bad, good, error in (
                (gid, 0, 65532, "native-uid"),
                (cwd, Path("/"), Path("/src"), "native-isolation"),
                (net, [(1, "lo"), (2, "eth0")], [(1, "lo")], "native-isolation"),
                (entries, [Path("/input/unexpected")], [], "native-mount"),
                (exists, True, False, "native-mount"),
                (
                    status,
                    "CapEff:\t0000000000000001",
                    "CapEff:\t0000000000000000",
                    "native-capabilities",
                ),
            ):
                mock.return_value = bad
                with self.assertRaisesRegex(ValueError, error):
                    native_peer.sandbox()
                mock.return_value = good
            readonly.f_flag = 0
            with self.assertRaisesRegex(ValueError, "native-mount"):
                native_peer.sandbox()
            readonly.f_flag = os.ST_RDONLY
            for flag, blocks in ((os.ST_RDONLY, 1), (0, 0), (0, 200000)):
                scratch.f_flag, scratch.f_blocks = flag, blocks
                with self.assertRaisesRegex(ValueError, "native-scratch"):
                    native_peer.sandbox()
            scratch.f_flag, scratch.f_blocks = 0, 1
            entries.side_effect = [[], [Path("/tmp/unexpected")]]
            with self.assertRaisesRegex(ValueError, "native-scratch"):
                native_peer.sandbox()

    def test_private_source_mount_is_bounded_readonly_and_worker_only(self) -> None:
        source = SimpleNamespace(f_flag=os.ST_RDONLY, f_blocks=256, f_frsize=4096)
        with (
            patch("worker.native_peer.os.statvfs", return_value=source),
            patch.object(Path, "iterdir", return_value=[Path("/src/worker")]) as entries,
        ):
            native_peer.source_mount()
            for flag, blocks in ((0, 256), (os.ST_RDONLY, 0), (os.ST_RDONLY, 257)):
                source.f_flag, source.f_blocks = flag, blocks
                with self.assertRaisesRegex(ValueError, "native-source-mount"):
                    native_peer.source_mount()
            source.f_flag, source.f_blocks = os.ST_RDONLY, 256
            for paths in ([], [Path("/src/worker"), Path("/src/runtime")]):
                entries.return_value = paths
                with self.assertRaisesRegex(ValueError, "native-source-mount"):
                    native_peer.source_mount()

    def test_prepare_checks_digest_before_scratch_creation(self) -> None:
        payload = b"qualified synthetic runtime"
        digest = hashlib.sha256(payload).hexdigest()
        with (
            patch.object(Path, "read_text", return_value=f"{digest} /lib/liba.so\n"),
            patch.object(Path, "open", side_effect=lambda *a, **k: io.BytesIO(payload)) as opened,
            patch.object(Path, "mkdir") as mkdir,
            patch("worker.native_peer.resource.setrlimit") as limits,
        ):
            for kind, cpu, fsize in (
                ("pdf", 10, 1048576),
                ("docx", 5, 1048576),
                ("pdf-batched-v2", 45, 64 * 1024**2),
                ("docx-scale-v2", 10, 1048576),
            ):
                native_peer.prepare(kind)
                limits.assert_any_call(resource.RLIMIT_CPU, (cpu, cpu))
                limits.assert_any_call(resource.RLIMIT_FSIZE, (fsize, fsize))
            self.assertEqual(mkdir.call_count, 12)
            mkdir.reset_mock()
            opened.side_effect = lambda *a, **k: io.BytesIO(b"wrong")
            with self.assertRaisesRegex(ValueError, "native-runtime-mismatch"):
                native_peer.prepare("pdf")
            mkdir.assert_not_called()

    def test_main_never_dispatches_after_failed_sandbox_or_prepare(self) -> None:
        with (
            patch("worker.native_peer.sys.argv", ["peer", "pdf"]),
            patch("worker.native_peer.sandbox") as sandbox,
            patch("worker.native_peer.prepare") as prepare,
            patch("worker.native_peer.convert", return_value=b"reply") as convert,
            patch("worker.native_peer.sys.stdin", SimpleNamespace(buffer=io.BytesIO(b"raw"))),
            patch("worker.native_peer.sys.stdout", SimpleNamespace(buffer=io.BytesIO())),
        ):
            sandbox.side_effect = ValueError("native-mount")
            with self.assertRaisesRegex(ValueError, "native-mount"):
                native_peer.main()
            prepare.assert_not_called()
            convert.assert_not_called()
            sandbox.side_effect = None
            prepare.side_effect = ValueError("native-runtime-mismatch")
            with self.assertRaisesRegex(ValueError, "native-runtime-mismatch"):
                native_peer.main()
            convert.assert_not_called()
            prepare.side_effect = None
            native_peer.main()
            convert.assert_called_once_with("pdf", b"raw")
        with (
            patch("worker.native_peer.sys.argv", ["peer", "bad"]),
            patch("worker.native_peer.sandbox", new=Mock()) as sandbox,
            self.assertRaisesRegex(ValueError, "native-kind"),
        ):
            native_peer.main()
        sandbox.assert_not_called()

    def test_candidate_fixed_streaming_dispatch(self) -> None:
        revision = "a" * 64
        source, sink = io.BytesIO(b"raw"), io.BytesIO()
        with (
            patch("worker.native_peer.sys.argv", ["peer", "pdf-batched-v2", revision]),
            patch("worker.native_peer.sandbox") as sandbox,
            patch("worker.native_peer.prepare") as prepare,
            patch("worker.pdf_batched.produce") as produce,
            patch("worker.pdf_batched_wire.write_events") as write,
            patch("worker.native_peer.sys.stdin", SimpleNamespace(buffer=source)),
            patch("worker.native_peer.sys.stdout", SimpleNamespace(buffer=sink)),
        ):
            native_peer.main()
            sandbox.assert_called_once_with()
            prepare.assert_called_once_with("pdf-batched-v2")
            args = produce.call_args.args
            self.assertEqual(
                args[:4],
                (source, revision, Path("/scratch/tmp"), pdf_batched.run_batched_tool),
            )
            self.assertFalse(args[4]())
            self.assertEqual(produce.call_args.kwargs, {"certify_failures": True})
            write.assert_called_once_with(produce.return_value, revision, sink)
        for args in ([], [revision.upper()], [revision + "\n"], [revision, "extra"], ["--limit=9"]):
            with (
                patch("worker.native_peer.sys.argv", ["peer", "pdf-batched-v2", *args]),
                patch("worker.native_peer.sandbox") as sandbox,
                self.assertRaisesRegex(ValueError, "native-kind"),
            ):
                native_peer.main()
            sandbox.assert_not_called()
