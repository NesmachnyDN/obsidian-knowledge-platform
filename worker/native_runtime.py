"""Shared native dependency closure check for the qualified DOCX runtime."""

from pathlib import Path


def native_inventory() -> None:
    paths = {
        line.split()[-1]
        for line in Path("/proc/self/maps").read_text().splitlines()
        if line.split()[-1].startswith("/")
        and (".so" in line.split()[-1] or "python3.12" in line.split()[-1])
    }
    expected = {
        line.split(maxsplit=1)[1]
        for line in Path("/opt/docx-native.sha256").read_text().splitlines()
    }
    if paths != expected:
        raise ValueError("unqualified-native-closure")
