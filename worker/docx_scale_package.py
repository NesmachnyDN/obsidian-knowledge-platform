"""Inactive DOCX scale admission, adapting the existing MIT-attributed DOCX checks."""

import struct
import xml.etree.ElementTree as ET
import zlib
from collections.abc import Iterator
from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from worker.docx_package import (
    MAX_RATIO,
    DocxError,
    archive_limits,
    entry_name,
    extraction_part,
    parse_xml,
    validate_package,
)

MiB = 1024 * 1024
MAX_INPUT = 32 * MiB
MAX_ENTRIES = 1024
MAX_DIRECTORY = 512 * 1024
MAX_NAME = 255
MAX_MEMBER = 32 * MiB
MAX_EXPANDED = 64 * MiB
MAX_XML = 4 * MiB
MAX_XML_TOTAL = 12 * MiB
MAX_NODES = 100000
MAX_NODES_TOTAL = 200000
MAX_RETAINED_XML = 8 * MiB
CHUNK = 64 * 1024


def ordinary_extra(raw: bytes, start: int, end: int) -> None:
    # Inspect extra-field IDs without interpreting unrelated metadata payloads.
    while start + 4 <= end:
        kind, length = struct.unpack_from("<HH", raw, start)
        if kind == 0x0001:
            raise DocxError("unsupported-archive-zip64")
        start += 4 + length
        if start > end:
            raise DocxError("invalid-archive-extra")
    if start != end:
        raise DocxError("invalid-archive-extra")


def validate_directory(raw: bytes, position: int, end: int, count: int) -> None:
    # Check raw fields before ZipFile can normalize ZIP64 member metadata.
    for _ in range(count):
        if position + 46 > end or raw[position : position + 4] != b"PK\x01\x02":
            raise DocxError("invalid-archive-directory")
        compressed, size, name, extra, comment, disk, _, _, offset = struct.unpack_from(
            "<2I5H2I", raw, position + 20
        )
        if 0xFFFFFFFF in (compressed, size, offset):
            raise DocxError("unsupported-archive-zip64")
        if disk:
            raise DocxError("invalid-archive-directory")
        extra_start = position + 46 + name
        position = extra_start + extra + comment
        if position > end:
            raise DocxError("invalid-archive-directory")
        ordinary_extra(raw, extra_start, extra_start + extra)
    if position != end:
        raise DocxError("invalid-archive-directory")


def directory_bounds(raw: bytes) -> tuple[int, int]:
    # Bound central-directory allocation BEFORE ZipFile constructs ZipInfo objects.
    # This profile admits single-disk ordinary ZIP, not ZIP64 or concatenated ZIPs.
    end = raw.rfind(b"PK\x05\x06", max(0, len(raw) - 65557))
    if end < 0 or end + 22 > len(raw):
        raise DocxError("invalid-archive-directory")
    _, disk, start_disk, disk_count, count, size, offset, comment = struct.unpack_from(
        "<4s4H2LH", raw, end
    )
    if disk or start_disk or disk_count != count or offset + size != end:
        raise DocxError("invalid-archive-directory")
    if end + 22 + comment != len(raw) or raw[max(0, end - 20) : end - 16] == b"PK\x06\x07":
        raise DocxError("invalid-archive-directory")
    if count > MAX_ENTRIES or size > MAX_DIRECTORY:
        raise DocxError("archive-limit")
    validate_directory(raw, offset, end, count)
    return count, offset


def admitted_entries(archive: ZipFile, count: int) -> dict[str, ZipInfo]:
    entries = archive.infolist()
    archive_limits(entries, MAX_ENTRIES, MAX_EXPANDED)
    if len(entries) != count:
        raise DocxError("archive-size-mismatch")
    seen: set[str] = set()
    result = {}
    for item in entries:
        name = entry_name(item, seen)
        if len(name) > MAX_NAME or item.file_size > MAX_MEMBER:
            raise DocxError("archive-member-limit")
        if item.flag_bits & ~0x080E:
            raise DocxError("unsafe-archive-entry")
        result[name] = item
    return result


def local_payload(raw: bytes, archive: ZipFile, item: ZipInfo, end: int) -> memoryview:
    # The standard library verifies the local signature/name and supported overlap
    # checks. Inspect the remaining fixed fields before consuming the compressed data.
    with archive.open(item):
        _, _, flags, method, _, _, crc, compressed, size, name, extra = struct.unpack_from(
            "<4s5H3I2H", raw, item.header_offset
        )
    if flags != item.flag_bits or method != item.compress_type:
        raise DocxError("archive-header-mismatch")
    if 0xFFFFFFFF in (compressed, size):
        raise DocxError("unsupported-archive-zip64")
    expected = (item.CRC, item.compress_size, item.file_size)
    start = item.header_offset + 30 + name + extra
    stop = start + item.compress_size
    if stop > end:
        raise DocxError("archive-overlap")
    ordinary_extra(raw, start - extra, start)
    if flags & 8:
        # Ordinary (non-ZIP64) data descriptor, with optional signature.
        descriptor_matches = any(
            position + 12 == end and struct.unpack_from("<3I", raw, position) == expected
            for position in (stop, stop + 4)
            if position == stop or raw[stop:position] == b"PK\x07\x08"
        )
        if not descriptor_matches or (crc, compressed, size) not in ((0, 0, 0), expected):
            raise DocxError("archive-header-mismatch")
    elif (crc, compressed, size) != expected:
        raise DocxError("archive-header-mismatch")
    elif stop != end:
        raise DocxError("archive-unlisted-data")
    return memoryview(raw)[start:stop]


def decoded_chunks(payload: memoryview, method: int) -> Iterator[bytes | memoryview]:
    if method == ZIP_STORED:
        for start in range(0, len(payload), CHUNK):
            yield payload[start : start + CHUNK]
        return
    decoder = zlib.decompressobj(-zlib.MAX_WBITS)
    for start in range(0, len(payload), CHUNK):
        chunk = decoder.decompress(payload[start : start + CHUNK], CHUNK)
        yield chunk
        while decoder.unconsumed_tail and not decoder.eof:
            yield decoder.decompress(decoder.unconsumed_tail, CHUNK)
        if decoder.unused_data:
            raise DocxError("archive-compression-mismatch")
    # A full output chunk can consume the final input byte while zlib
    # still has pending output. Drain it without an unbounded flush.
    while not decoder.eof:
        chunk = decoder.decompress(b"", CHUNK)
        if not chunk and not decoder.eof:
            raise DocxError("archive-compression-mismatch")
        yield chunk
    if decoder.unused_data:
        raise DocxError("archive-compression-mismatch")


def is_opaque_emf(name: str) -> bool:
    path = PurePosixPath(name)
    return path.parent == PurePosixPath("word/media") and path.suffix.casefold() == ".emf"


def emf_header(prefix: bytearray, size: int) -> bool:
    # MS-EMF Header Object; RFC 7903. This is a bounded identity check,
    # never full image validation, decoding, rendering or record traversal.
    if len(prefix) < 88:
        return False
    record, header_size = struct.unpack_from("<II", prefix)
    signature, _, declared_size, records = struct.unpack_from("<4I", prefix, 40)
    return bool(
        record == 1
        and 88 <= header_size <= size
        and header_size % 4 == 0
        and size % 4 == 0
        and signature == 0x464D4520
        and declared_size == size
        and 3 <= records <= (size - header_size) // 8 + 1
    )


def raster_signature(name: str, prefix: bytearray) -> bool:
    suffix = PurePosixPath(name).suffix.casefold()
    signatures = {
        ".png": (b"\x89PNG\r\n\x1a\n",),
        ".jpeg": (b"\xff\xd8\xff",),
        ".jpg": (b"\xff\xd8\xff",),
        ".gif": (b"GIF87a", b"GIF89a"),
    }
    return prefix.startswith(signatures.get(suffix, ()))


@dataclass
class ScalePackage:
    raw: bytes
    archive: ZipFile
    entries: dict[str, ZipInfo]
    ends: dict[int, int]
    expanded: int = 0
    xml_bytes: int = 0
    nodes: int = 0
    retained_bytes: int = 0

    def read(self, name: str, retain: bool) -> bytearray:
        item = self.entries[name]
        payload = local_payload(self.raw, self.archive, item, self.ends[item.header_offset])
        data = bytearray()
        prefix = bytearray()
        opaque = is_opaque_emf(name)
        prefix_limit = 88 if opaque else 8
        size = crc = 0
        for chunk in decoded_chunks(payload, item.compress_type):
            size += len(chunk)
            self.expanded += len(chunk)
            if size > item.file_size:
                raise DocxError("archive-size-mismatch")
            if self.expanded > MAX_EXPANDED or size > MAX_RATIO * item.compress_size:
                raise DocxError("archive-limit")
            crc = zlib.crc32(chunk, crc)
            if retain:
                data.extend(chunk)
            elif len(prefix) < prefix_limit:
                prefix.extend(chunk[: prefix_limit - len(prefix)])
        if size != item.file_size or crc != item.CRC:
            raise DocxError("archive-crc-or-size-mismatch")
        if not retain:
            signature_ok = emf_header(prefix, size) if opaque else raster_signature(name, prefix)
            if not signature_ok:
                raise DocxError("invalid-image-signature")
        return data

    def xml(self, name: str) -> ET.Element:
        size = self.entries[name].file_size
        if size > MAX_XML or self.xml_bytes + size > MAX_XML_TOTAL:
            raise DocxError("xml-byte-limit")
        data = self.read(name, True)
        root, count = parse_xml(data, MAX_XML, min(MAX_NODES, MAX_NODES_TOTAL - self.nodes))
        self.xml_bytes += len(data)
        self.nodes += count
        if extraction_part(name, root):
            self.retained_bytes += len(data)
            if self.retained_bytes > MAX_RETAINED_XML:
                raise DocxError("retained-xml-limit")
        return root

    def binary(self, name: str) -> None:
        self.read(name, False)


def scale_package(raw: bytes) -> tuple[dict[str, ET.Element], dict[str, tuple[str, str]], bool]:
    if not 0 < len(raw) <= MAX_INPUT:
        raise DocxError("source-limit")
    count, directory = directory_bounds(raw)
    with ZipFile(BytesIO(raw)) as archive:
        entries = admitted_entries(archive, count)
        offsets = sorted(item.header_offset for item in entries.values())
        if len(set(offsets)) != len(offsets) or (offsets and offsets[0] != 0):
            raise DocxError("archive-overlap-or-prefix")
        ends = dict(zip(offsets, [*offsets[1:], directory], strict=True))
        reader = ScalePackage(raw, archive, entries, ends)
        opaque_emf = {name for name in entries if is_opaque_emf(name)}
        return validate_package(entries, reader.xml, reader.binary, False, opaque_emf=opaque_emf)
