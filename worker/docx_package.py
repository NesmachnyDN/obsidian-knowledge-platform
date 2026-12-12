"""Bounded in-memory OOXML admission; no filesystem extraction or network.

Adapted from OKS engine/extraction.py and engine/practical_ooxml.py at
85fdb98a391375dbeef1c2086bae039fae1fb923 (MIT, Dmitry Nesmachny, 2026).
See docs/discovery/p1b-docx-structure.md for attribution and limits.
"""

import re
import stat
import xml.etree.ElementTree as ET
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
REL_TYPE = "application/vnd.openxmlformats-package.relationships+xml"
DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"


def safe_name(name: str) -> str:
    if (
        any(c in name for c in ("\\", ":", "%", "?", "#"))
        or any(ord(c) < 32 or ord(c) > 126 for c in name)
        or any(p in ("", ".", "..") for p in name.split("/"))
    ):
        raise ValueError("unsafe-part-name")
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
        raise ValueError("unsafe-archive-entry")
    seen.add(name.casefold())
    return name


def read_parts(raw: bytes) -> dict[str, bytes]:
    if not 0 < len(raw) <= MAX_INPUT:
        raise ValueError("source-limit")
    parts: dict[str, bytes] = {}
    seen: set[str] = set()
    expanded = 0
    with ZipFile(BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) > MAX_ENTRIES or sum(i.file_size for i in entries) > MAX_EXPANDED:
            raise ValueError("archive-limit")
        for item in entries:
            name = entry_name(item, seen)
            with archive.open(item) as stream:
                data = stream.read(min(item.file_size, MAX_EXPANDED - expanded) + 1)
                if len(data) != item.file_size or stream.read(1):
                    raise ValueError("archive-size-mismatch")
            expanded += len(data)
            if expanded > MAX_EXPANDED:
                raise ValueError("archive-limit")
            parts[name] = data
    return parts


def safe_xml(raw: bytes) -> ET.Element:
    if len(raw) > MAX_XML:
        raise ValueError("xml-limit")
    text = raw.decode("utf-8", "strict")
    declaration = re.match(r"^\ufeff?<\?xml\s+[^?]*\?>", text)
    if declaration:
        encoding = re.search(r"""encoding\s*=\s*["']([^"']+)["']""", declaration.group())
        if encoding and encoding.group(1).casefold() != "utf-8":
            raise ValueError("unsupported-xml-encoding")
    content = text[declaration.end() :] if declaration else text
    if "\x00" in text or "<!DOCTYPE" in content or "<!ENTITY" in content or "<?" in content:
        raise ValueError("unsafe-xml")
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
            if depth > 64 or count > 50000:
                raise ValueError("xml-limit")
        else:
            depth -= 1
    if root is None:
        raise ValueError("empty-xml")
    return root


def target_name(owner: str, target: str) -> str:
    parts = [] if target.startswith("/") else list(PurePosixPath(owner).parent.parts)
    for component in target.removeprefix("/").split("/"):
        if component == "..":
            if not parts:
                raise ValueError("relationship-escapes-package")
            parts.pop()
        else:
            parts.append(safe_name(component))
    return safe_name("/".join(parts))


def owner_name(name: str) -> str:
    if name == "_rels/.rels":
        return ""
    path = PurePosixPath(name)
    if path.parent.name != "_rels":
        raise ValueError("invalid-relationship-part")
    return str(path.parent.parent / path.name.removesuffix(".rels"))


def relationships(
    name: str, root: ET.Element, parts: dict[str, bytes]
) -> dict[str, tuple[str, str]]:
    owner = owner_name(name)
    if root.tag != REL + "Relationships" or (owner and owner not in parts):
        raise ValueError("invalid-relationships")
    result: dict[str, tuple[str, str]] = {}
    for node in root:
        kind, identity = node.get("Type", ""), node.get("Id", "")
        if (
            node.tag != REL + "Relationship"
            or len(node)
            or (node.text or "").strip()
            or node.get("TargetMode", "Internal") != "Internal"
        ):
            raise ValueError("external-or-invalid-relationship")
        target = target_name(owner, node.get("Target", ""))
        if not identity or identity in result or target not in parts or not kind:
            raise ValueError("invalid-relationship")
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
            raise ValueError("active-relationship")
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
    root: ET.Element, parts: dict[str, bytes]
) -> tuple[dict[str, str], dict[str, str]]:
    if root.tag != CONTENT + "Types":
        raise ValueError("invalid-content-types")
    overrides: dict[str, str] = {}
    defaults: dict[str, str] = {}
    for node in root:
        kind = node.get("ContentType", "").casefold()
        if not kind or any(
            term in kind for term in ("macroenabled", "vba", "oleobject", "activex")
        ):
            raise ValueError("active-content-type")
        if len(node) or (node.text or "").strip():
            raise ValueError("invalid-content-types")
        if node.tag == CONTENT + "Override":
            target = node.get("PartName", "")
            if not target.startswith("/") or target[1:] not in parts or target[1:] in overrides:
                raise ValueError("invalid-content-type-target")
            overrides[target[1:]] = kind
        elif node.tag == CONTENT + "Default":
            ext = node.get("Extension", "").casefold()
            if not re.fullmatch(r"[a-z0-9]+", ext) or ext in defaults:
                raise ValueError("invalid-content-type-default")
            defaults[ext] = kind
        else:
            raise ValueError("invalid-content-types")
    return overrides, defaults


def content_types(root: ET.Element, parts: dict[str, bytes]) -> None:
    overrides, defaults = declared_types(root, parts)
    if overrides.get(MAIN) != DOCX_TYPE:
        raise ValueError("invalid-main-content-type")
    for name in parts:
        if name == "[Content_Types].xml":
            continue
        ext = "rels" if name.endswith("/.rels") else PurePosixPath(name).suffix[1:].casefold()
        kind = overrides.get(name, defaults.get(ext, ""))
        if not matches_part_type(name, kind):
            raise ValueError("part-content-type-mismatch")


def package(raw: bytes) -> tuple[dict[str, ET.Element], dict[str, tuple[str, str]], bool]:
    parts = read_parts(raw)
    types = safe_xml(parts["[Content_Types].xml"])
    content_types(types, parts)
    xml = {"[Content_Types].xml": types}
    rels: dict[str, dict[str, tuple[str, str]]] = {}
    for name, data in parts.items():
        if name == "[Content_Types].xml":
            continue
        low = name.casefold()
        if any(term in low for term in ("vbaproject", "activex", "/embeddings/", "vbadata")):
            raise ValueError("active-part")
        if low.endswith((".xml", ".rels")):
            xml[name] = safe_xml(data)
            if low.endswith(".rels"):
                rels[name] = relationships(name, xml[name], parts)
            elif xml[name].tag == REL + "Relationships":
                raise ValueError("misnamed-relationships")
        elif not low.endswith((".png", ".jpg", ".jpeg", ".gif")):
            raise ValueError("unsupported-part")
    roots = [
        target for kind, target in rels["_rels/.rels"].values() if kind == OFFICE + "officeDocument"
    ]
    if roots != [MAIN] or MAIN not in xml:
        raise ValueError("invalid-document-root")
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
