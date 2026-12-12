"""Authored replacement for missing historical nested DOCX, independent of parser."""

from io import BytesIO
from zipfile import ZIP_STORED, ZipFile, ZipInfo

NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
PKG = "http://schemas.openxmlformats.org/package/2006"
OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def paragraph(text: str, style: str = "") -> str:
    props = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f"<w:p>{props}<w:r><w:t>{text}</w:t></w:r></w:p>"


def nested_body() -> str:
    table = (
        '<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
        "<w:tr><w:tc>"
        + paragraph("AlphaKey")
        + "</w:tc><w:tc>"
        + paragraph("AlphaValue")
        + '</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>'
        + paragraph("Merged unique value")
        + "</w:tc></w:tr></w:tbl>"
    )
    return (
        paragraph("Solution architecture", "Heading1")
        + paragraph("Граница", "Heading2")
        + paragraph("REQ-DOC-43: Exact evidence.")
        + paragraph("Distinct list item", "ListBullet")
        + table
        + paragraph("End section", "Heading2")
        + paragraph("REQ-DOC-430: Second evidence.")
    )


def parts(body: str) -> dict[str, bytes]:
    return {
        "[Content_Types].xml": (
            f'<Types xmlns="{PKG}/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            "</Types>"
        ).encode(),
        "_rels/.rels": (
            f'<Relationships xmlns="{PKG}/relationships"><Relationship Id="rId1" '
            f'Type="{OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>'
        ).encode(),
        "word/document.xml": f'<w:document xmlns:w="{NS}"><w:body>{body}</w:body></w:document>'.encode(),
    }


def archive(parts: dict[str, bytes]) -> bytes:
    buf = BytesIO()
    with ZipFile(buf, "w") as out:
        for name, data in sorted(parts.items()):
            info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_STORED
            out.writestr(info, data)
    return buf.getvalue()


def nested() -> bytes:
    return archive(parts(nested_body()))
