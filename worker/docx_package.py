"""Bounded in-memory OOXML admission; no filesystem extraction or network.

Adapted from OKS engine/extraction.py and engine/practical_ooxml.py at
85fdb98a391375dbeef1c2086bae039fae1fb923 (MIT, Dmitry Nesmachny, 2026).
See docs/discovery/p1b-docx-structure.md for attribution and limits.
"""

import re
import stat
import xml.etree.ElementTree as ET
from collections.abc import Callable, Collection
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

MAX_INPUT = 65536
MAX_ENTRIES = 256
MAX_EXPANDED = 8 * 1024 * 1024
MAX_XML = 1024 * 1024
MAX_RATIO = 200
CONTENT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
MAIN = "word/document.xml"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R = "{" + OFFICE.removesuffix("/") + "}"
BLIP = "{http://schemas.openxmlformats.org/drawingml/2006/main}blip"
REL_TYPE = "application/vnd.openxmlformats-package.relationships+xml"
DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"


class DocxError(ValueError):
    """Fixed admission refusal reason, safe to expose in the inactive profile."""


def safe_name(name: str) -> str:
    if (
        any(c in name for c in ("\\", ":", "%", "?", "#"))
        or any(ord(c) < 32 or ord(c) > 126 for c in name)
        or any(p in ("", ".", "..") for p in name.split("/"))
    ):
        raise DocxError("unsafe-part-name")
    return name


def entry_name(item: ZipInfo, seen: set[str]) -> str:
    name = safe_name(item.filename)
    if (
        name.casefold() in seen
        or item.orig_filename != name
        or item.flag_bits & 1
        or item.external_attr & 0x10
        or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
        or item.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
        or item.file_size > MAX_RATIO * item.compress_size
    ):
        raise DocxError("unsafe-archive-entry")
    seen.add(name.casefold())
    return name


def archive_limits(entries: list[ZipInfo], max_entries: int, max_expanded: int) -> None:
    if len(entries) > max_entries or sum(i.file_size for i in entries) > max_expanded:
        raise DocxError("archive-limit")


def read_parts(raw: bytes) -> dict[str, bytes]:
    if not 0 < len(raw) <= MAX_INPUT:
        raise DocxError("source-limit")
    parts: dict[str, bytes] = {}
    seen: set[str] = set()
    expanded = 0
    with ZipFile(BytesIO(raw)) as archive:
        entries = archive.infolist()
        archive_limits(entries, MAX_ENTRIES, MAX_EXPANDED)
        for item in entries:
            name = entry_name(item, seen)
            with archive.open(item) as stream:
                data = stream.read(min(item.file_size, MAX_EXPANDED - expanded) + 1)
                if len(data) != item.file_size or stream.read(1):
                    raise DocxError("archive-size-mismatch")
            expanded += len(data)
            if expanded > MAX_EXPANDED:
                raise DocxError("archive-limit")
            parts[name] = data
    return parts


def safe_xml(raw: bytes) -> ET.Element:
    return parse_xml(raw, MAX_XML, 50000)[0]


def parse_xml(raw: bytes | bytearray, max_bytes: int, max_nodes: int) -> tuple[ET.Element, int]:
    if len(raw) > max_bytes:
        raise DocxError("xml-limit")
    text = raw.decode("utf-8", "strict")
    declaration = re.match(r"^\ufeff?<\?xml\s+[^?]*\?>", text)
    if declaration:
        encoding = re.search(r"""encoding\s*=\s*["']([^"']+)["']""", declaration.group())
        if encoding and encoding.group(1).casefold() != "utf-8":
            raise DocxError("unsupported-xml-encoding")
    content = text[declaration.end() :] if declaration else text
    if "\x00" in text or "<!DOCTYPE" in content or "<!ENTITY" in content or "<?" in content:
        raise DocxError("unsafe-xml")
    depth = count = 0
    root: ET.Element | None = None
    events = ET.iterparse(
        BytesIO(raw), events=("start", "end"), parser=ET.XMLParser(encoding="utf-8")
    )
    for event, node in events:
        if event == "start":
            if root is None:
                root = node
            depth += 1
            count += 1
            if depth > 64 or count > max_nodes:
                raise DocxError("xml-limit")
        else:
            depth -= 1
    if root is None:
        raise DocxError("empty-xml")
    return root, count


def target_name(owner: str, target: str) -> str:
    parts = [] if target.startswith("/") else list(PurePosixPath(owner).parent.parts)
    for component in target.removeprefix("/").split("/"):
        if component == "..":
            if not parts:
                raise DocxError("relationship-escapes-package")
            parts.pop()
        else:
            parts.append(safe_name(component))
    return safe_name("/".join(parts))


def owner_name(name: str) -> str:
    if name == "_rels/.rels":
        return ""
    path = PurePosixPath(name)
    if path.parent.name != "_rels":
        raise DocxError("invalid-relationship-part")
    return str(path.parent.parent / path.name.removesuffix(".rels"))


def relationships(
    name: str, root: ET.Element, parts: Collection[str]
) -> dict[str, tuple[str, str]]:
    owner = owner_name(name)
    if root.tag != REL + "Relationships" or (owner and owner not in parts):
        raise DocxError("invalid-relationships")
    result: dict[str, tuple[str, str]] = {}
    for node in root:
        kind, identity = node.get("Type", ""), node.get("Id", "")
        if node.tag != REL + "Relationship" or len(node) or (node.text or "").strip():
            raise DocxError("invalid-relationship")
        mode = node.get("TargetMode", "Internal")
        if mode == "External":
            raise DocxError("external-or-invalid-relationship")
        if mode != "Internal":
            raise DocxError("invalid-relationship")
        target = target_name(owner, node.get("Target", ""))
        if not identity or identity in result or target not in parts or not kind:
            raise DocxError("invalid-relationship")
        if kind.rsplit("/", 1)[-1].casefold() in {
            "vbaproject",
            "vbadata",
            "oleobject",
            "package",
            "attachedtemplate",
            "afchunk",
            "control",
            "activexcontrol",
            "externalLink".casefold(),
        }:
            raise DocxError("active-relationship")
        result[identity] = (kind, target)
    return result


def matches_part_type(name: str, kind: str) -> bool:
    suffix = ".rels" if name.endswith("/.rels") else PurePosixPath(name).suffix.casefold()
    if suffix == ".rels":
        return kind == REL_TYPE
    if suffix == ".xml":
        return kind != REL_TYPE and (
            kind in ("application/xml", "text/xml") or kind.endswith("+xml")
        )
    return kind == {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
    }.get(suffix)


def declared_types(
    root: ET.Element, parts: Collection[str]
) -> tuple[dict[str, str], dict[str, str]]:
    if root.tag != CONTENT + "Types":
        raise DocxError("invalid-content-types")
    overrides: dict[str, str] = {}
    defaults: dict[str, str] = {}
    for node in root:
        kind = node.get("ContentType", "").casefold()
        if not kind:
            raise DocxError("invalid-content-types")
        if any(term in kind for term in ("macroenabled", "vba", "oleobject", "activex")):
            raise DocxError("active-content-type")
        if len(node) or (node.text or "").strip():
            raise DocxError("invalid-content-types")
        if node.tag == CONTENT + "Override":
            target = node.get("PartName", "")
            if not target.startswith("/") or target[1:] not in parts or target[1:] in overrides:
                raise DocxError("invalid-content-type-target")
            overrides[target[1:]] = kind
        elif node.tag == CONTENT + "Default":
            ext = node.get("Extension", "").casefold()
            if not re.fullmatch(r"[a-z0-9]+", ext) or ext in defaults:
                raise DocxError("invalid-content-type-default")
            defaults[ext] = kind
        else:
            raise DocxError("invalid-content-types")
    return overrides, defaults


def content_types(
    root: ET.Element, parts: Collection[str], opaque_emf: Collection[str] = ()
) -> None:
    overrides, defaults = declared_types(root, parts)
    if overrides.get(MAIN) != DOCX_TYPE:
        raise DocxError("invalid-main-content-type")
    for name in parts:
        if name == "[Content_Types].xml":
            continue
        ext = "rels" if name.endswith("/.rels") else PurePosixPath(name).suffix[1:].casefold()
        kind = overrides.get(name, defaults.get(ext, ""))
        matched = (
            kind in ("image/emf", "image/x-emf")
            if name in opaque_emf
            else matches_part_type(name, kind)
        )
        if not matched:
            raise DocxError("part-content-type-mismatch")


def extraction_part(name: str, root: ET.Element) -> bool:
    return name == MAIN or root.tag in (W + "hdr", W + "ftr")


def package(raw: bytes) -> tuple[dict[str, ET.Element], dict[str, tuple[str, str]], bool]:
    parts = read_parts(raw)
    return validate_package(parts, lambda name: safe_xml(parts[name]), lambda name: None, True)


def is_xml_part(name: str, opaque_emf: Collection[str] = ()) -> bool:
    low = name.casefold()
    if any(term in low for term in ("vbaproject", "activex", "/embeddings/", "vbadata")):
        raise DocxError("active-part")
    if low.endswith((".xml", ".rels")):
        return True
    if name in opaque_emf or low.endswith((".png", ".jpg", ".jpeg", ".gif")):
        return False
    raise DocxError("unsupported-part")


def referenced_ids(root: ET.Element) -> tuple[set[str], set[str]]:
    references = set()
    images = set()
    for node in root.iter():
        for attribute in (R + "id", R + "embed", R + "link"):
            if attribute in node.attrib:
                references.add(node.attrib[attribute])
        if node.tag == BLIP:
            identity = node.get(R + "embed", "")
            if not identity or R + "link" in node.attrib:
                raise DocxError("invalid-image-reference")
            images.add(identity)
    return references, images


def verify_opaque_emf_references(
    opaque_emf: Collection[str],
    references: dict[str, tuple[set[str], set[str]]],
    by_owner: dict[str, dict[str, tuple[str, str]]],
) -> None:
    # This exception is only for actual internal DrawingML image references.
    # It never grants arbitrary unused or non-image binary package parts.
    if any(
        target in opaque_emf and kind != OFFICE + "image"
        for relations in by_owner.values()
        for kind, target in relations.values()
    ):
        raise DocxError("invalid-image-target")
    referenced = {
        by_owner[part][identity][1]
        for part, (_, images) in references.items()
        for identity in images
    }
    if not set(opaque_emf) <= referenced:
        raise DocxError("invalid-image-reference")


def verify_references(
    references: dict[str, tuple[set[str], set[str]]],
    rels: dict[str, dict[str, tuple[str, str]]],
    opaque_emf: Collection[str] = (),
) -> None:
    by_owner = {owner_name(name): relations for name, relations in rels.items()}
    for relations in rels.values():
        for kind, target in relations.values():
            if kind == OFFICE + "image" and is_xml_part(target, opaque_emf):
                raise DocxError("invalid-image-target")
    for part, (identities, images) in references.items():
        relations = by_owner.get(part, {})
        if not identities <= relations.keys():
            raise DocxError("invalid-relationship-reference")
        if any(relations[identity][0] != OFFICE + "image" for identity in images):
            raise DocxError("invalid-image-reference")
    if opaque_emf:
        verify_opaque_emf_references(opaque_emf, references, by_owner)


def validate_package(
    parts: Collection[str],
    read_xml: Callable[[str], ET.Element],
    verify_binary: Callable[[str], None],
    retain_all: bool,
    *,
    opaque_emf: Collection[str] = (),
) -> tuple[dict[str, ET.Element], dict[str, tuple[str, str]], bool]:
    types = read_xml("[Content_Types].xml")
    content_types(types, parts, opaque_emf)
    xml = {"[Content_Types].xml": types} if retain_all else {}
    rels: dict[str, dict[str, tuple[str, str]]] = {}
    del types
    references: dict[str, tuple[set[str], set[str]]] = {}
    for name in parts:
        if name == "[Content_Types].xml":
            continue
        if not is_xml_part(name, opaque_emf):
            verify_binary(name)
            continue
        root = read_xml(name)
        if name.casefold().endswith(".rels"):
            rels[name] = relationships(name, root, parts)
        elif root.tag == REL + "Relationships":
            raise DocxError("misnamed-relationships")
        elif not retain_all:
            references[name] = referenced_ids(root)
        if retain_all or extraction_part(name, root):
            xml[name] = root
        del root
    if not retain_all:
        verify_references(references, rels, opaque_emf)
    roots = [
        target for kind, target in rels["_rels/.rels"].values() if kind == OFFICE + "officeDocument"
    ]
    if roots != [MAIN] or MAIN not in xml:
        raise DocxError("invalid-document-root")
    unknown = any(not known_part(name) for name in parts)
    return xml, rels.get("word/_rels/document.xml.rels", {}), unknown


def known_part(name: str) -> bool:
    # Only conventional layout/style/metadata parts, or furniture supported
    # by the body reference traversal, can be excluded from coverage.
    if name in {
        MAIN,
        "[Content_Types].xml",
        "word/styles.xml",
        "word/stylesWithEffects.xml",
        "word/settings.xml",
        "word/webSettings.xml",
        "word/fontTable.xml",
        "word/numbering.xml",
        "docProps/core.xml",
        "docProps/app.xml",
        "docProps/thumbnail.jpeg",
        "word/theme/theme1.xml",
    }:
        return True
    if name.endswith(".rels"):
        return True
    return bool(re.fullmatch(r"word/(header|footer)[1-9][0-9]*\.xml", name))
