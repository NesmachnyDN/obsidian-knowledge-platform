"""Explicit producer-only DOCX candidate, without a product dispatch entry."""

from worker.docx_native import Evidence, _extract_profile
from worker.docx_scale_package import MiB, scale_package

PROFILE = "docx-zip-xml-structural-scale-v2"
MAX_UNITS = 8192
MAX_EXCERPT_BYTES = 4 * MiB


def extract_scale(raw: bytes) -> dict[str, object]:
    return _extract_profile(
        raw,
        PROFILE,
        scale_package,
        Evidence(max_units=MAX_UNITS, max_excerpt_bytes=MAX_EXCERPT_BYTES, nested_tables=True),
        detailed=True,
    )
