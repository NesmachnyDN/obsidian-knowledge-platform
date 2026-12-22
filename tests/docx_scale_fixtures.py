"""Deterministic authored OOXML and independent path/text gold for #142."""

import random
import struct
import zlib
from dataclasses import dataclass
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from tests.p1b_docx_fixtures import NS, OFFICE, PKG, paragraph, parts

DRAW = "http://schemas.openxmlformats.org/drawingml/2006"
REL = f"{PKG}/relationships"
TOPICS = (
    "Check the interface contract; проверка границы сервиса и версии схемы.",
    "Map a request to its response; сопоставьте запрос и результат обработки.",
    "Measure latency and throughput; измерьте задержку и пропускную способность.",
    "Record the observed event; сохраните источник и точную ссылку на документ.",
)
REPEAT = "REPEAT-DOCX-142 повторяемый"


@dataclass(frozen=True)
class Shape:
    images: int
    width: int
    height: int
    paragraphs: int
    long_clauses: int


SHAPES = {
    "small": Shape(2, 48, 40, 12, 8),
    "large": Shape(12, 1118, 840, 1800, 1200),
    "overflow": Shape(13, 1118, 840, 1800, 1200),
    "text-heavy": Shape(2, 48, 40, 6400, 18000),
}


def png_chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def sensor_png(width: int, height: int, seed: int) -> bytes:
    # Synthetic RGB sensor visualization: channel noise with regularly spaced
    # calibration grid lines and a moving trace. Every byte belongs to a pixel.
    rng = random.Random(seed)
    pixels = bytearray()
    for y in range(height):
        row = bytearray(rng.randbytes(3 * width))
        if y % 113 == 0:
            row[:] = b"\x23\x38\x50" * width
        for x in range(0, width, 97):
            row[3 * x : 3 * x + 3] = b"\x23\x38\x50"
        x = (seed * 13 + y * 7) % width
        row[3 * x : 3 * x + 3] = b"\xff\xf0\x00"
        pixels.append(0)  # PNG filter None
        pixels.extend(row)
    header = struct.pack(">2I5B", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(pixels, 6))
        + png_chunk(b"IEND", b"")
    )


def jpeg_swatch() -> bytes:
    # Authored baseline grayscale JPEG: one 8x8 mid-gray DCT block.
    # Custom one-symbol DC (zero) and AC (EOB) Huffman tables; two zero bits.
    def segment(marker: int, data: bytes) -> bytes:
        return bytes((255, marker)) + struct.pack(">H", len(data) + 2) + data

    counts = b"\x01" + bytes(15)
    return (
        b"\xff\xd8"
        + segment(0xE0, b"JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00")
        + segment(0xDB, b"\x00" + bytes([1] * 64))
        + segment(0xC0, b"\x08\x00\x08\x00\x08\x01\x01\x11\x00")
        + segment(0xC4, b"\x00" + counts + b"\x00\x10" + counts + b"\x00")
        + segment(0xDA, b"\x01\x01\x00\x00\x3f\x00")
        + b"\x3f\xff\xd9"
    )


def image_run(number: int, name: str) -> str:
    # OPC internal relationship and DrawingML picture with original raster part.
    return (
        f'<w:r><w:drawing><wp:inline xmlns:wp="{DRAW}/wordprocessingDrawing" '
        f'xmlns:a="{DRAW}/main" xmlns:pic="{DRAW}/picture" xmlns:r="{OFFICE}">'
        '<wp:extent cx="914400" cy="685800"/>'
        f'<wp:docPr id="{number}" name="Sensor {number}"/>'
        f'<a:graphic><a:graphicData uri="{DRAW}/picture"><pic:pic>'
        f'<pic:nvPicPr><pic:cNvPr id="0" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="image{number}"/><a:stretch><a:fillRect/>'
        '</a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/>'
        '<a:ext cx="914400" cy="685800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/>'
        "</a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
    )


def prose(index: int, repeat: bool = False) -> str:
    return f"Section {index:05d}. {TOPICS[index % len(TOPICS)]}" + (f" {REPEAT}" if repeat else "")


def long_text(clauses: int) -> str:
    return " ".join(prose(i) for i in range(clauses)) + " LONG-END-142 длинный"


def nested_table() -> str:
    grid = '<w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>'
    inner = (
        f"<w:tbl>{grid}<w:tr><w:tc>{paragraph('INNER-LEFT-142 ключ')}</w:tc>"
        f"<w:tc>{paragraph('INNER-142 Вложенная ячейка')}</w:tc></w:tr></w:tbl>"
    )
    return (
        f'<w:tbl>{grid}<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>'
        f"{paragraph('OUTER-142 таблица')}{inner}"
        f"{paragraph('AFTER-INNER-142 после таблицы')}</w:tc></w:tr></w:tbl>"
    )


def authored_parts(shape: Shape, *, seed: int = 0) -> dict[str, bytes]:
    names = [f"sensor{i}.png" for i in range(1, shape.images + 1)] + ["swatch.jpeg"]
    body = [paragraph("ARCH-142 Архитектурный обзор", "Heading1")]
    body.extend(
        paragraph(prose(i, i in (0, shape.paragraphs - 1))) for i in range(shape.paragraphs)
    )
    body.append(paragraph(long_text(shape.long_clauses)))
    body.extend(f"<w:p>{image_run(i, name)}</w:p>" for i, name in enumerate(names, 1))
    body.append(
        "<w:p><w:r><w:t>MIXED-BEFORE-142</w:t></w:r>"
        + image_run(len(names) + 1, names[0]).replace(
            f'embed="image{len(names) + 1}"', 'embed="image1"'
        )
        + "<w:r><w:t>MIXED-AFTER-142</w:t></w:r></w:p>"
    )
    body.extend((nested_table(), paragraph("LATE-142 поздний результат " + REPEAT)))
    body.append(
        f'<w:sectPr><w:headerReference xmlns:r="{OFFICE}" r:id="header" w:type="default"/></w:sectPr>'
    )
    data = parts("".join(body))
    data["[Content_Types].xml"] = data["[Content_Types].xml"].replace(
        b"</Types>",
        b'<Default Extension="png" ContentType="image/png"/>'
        b'<Default Extension="jpeg" ContentType="image/jpeg"/>'
        b'<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
        b'<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    )
    relations = [
        f'<Relationship Id="image{i}" Type="{OFFICE}/image" Target="media/{name}"/>'
        for i, name in enumerate(names, 1)
    ]
    relations.append(f'<Relationship Id="header" Type="{OFFICE}/header" Target="header1.xml"/>')
    relations.append(f'<Relationship Id="styles" Type="{OFFICE}/styles" Target="styles.xml"/>')
    data["word/_rels/document.xml.rels"] = (
        f'<Relationships xmlns="{REL}">' + "".join(relations) + "</Relationships>"
    ).encode()
    data["word/header1.xml"] = (
        f'<w:hdr xmlns:w="{NS}">{paragraph("HEADER-142 Технический отчёт")}</w:hdr>'.encode()
    )
    # A nonretained XML part, including realistic style metadata.
    data["word/styles.xml"] = (
        f'<w:styles xmlns:w="{NS}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>'.encode()
    )
    for i, name in enumerate(names[:-1], 1):
        data[f"word/media/{name}"] = sensor_png(shape.width, shape.height, i + seed)
    data["word/media/swatch.jpeg"] = jpeg_swatch()
    return data


def pack(data: dict[str, bytes], compress: bool = True) -> bytes:
    buf = BytesIO()
    with ZipFile(buf, "w") as archive:
        for name, value in sorted(data.items()):
            info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            if compress and (
                name.endswith((".xml", ".rels", ".jpeg", ".png"))
                and name != "word/media/sensor1.png"
            ):
                info.compress_type = ZIP_DEFLATED
            else:
                info.compress_type = ZIP_STORED
            archive.writestr(info, value)
    return buf.getvalue()


def fixture(name: str) -> bytes:
    return pack(authored_parts(SHAPES[name]))


def gold(shape: Shape) -> list[tuple[str, list[int], list[int] | None, str, str]]:
    # Explicit physical paths from the authored design. No XML traversal or
    # production extractor participates in the expected address calculation.
    main = "word/document.xml"
    table_index = shape.paragraphs + shape.images + 4
    outer = [0, 1, 0, 2]
    entries: list[tuple[str, list[int], list[int] | None, str, str]] = [
        (main, [0, 0], None, "heading", "ARCH-142 Архитектурный обзор")
    ]
    entries.extend(
        (main, [0, i + 1], None, "text", prose(i, i in (0, shape.paragraphs - 1)))
        for i in range(shape.paragraphs)
    )
    entries.extend(
        (
            (main, [0, shape.paragraphs + 1], None, "text", long_text(shape.long_clauses)),
            (main, [0, table_index, 1, 0, 1], outer, "text", "OUTER-142 таблица"),
            (main, [0, table_index, 1, 0, 2, 1, 0, 0], [0, 1, 0, 1], "text", "INNER-LEFT-142 ключ"),
            (
                main,
                [0, table_index, 1, 0, 2, 1, 1, 0],
                [0, 1, 1, 2],
                "text",
                "INNER-142 Вложенная ячейка",
            ),
            (main, [0, table_index, 1, 0, 3], outer, "text", "AFTER-INNER-142 после таблицы"),
            (main, [0, table_index + 1], None, "text", "LATE-142 поздний результат " + REPEAT),
            ("word/header1.xml", [0], None, "furniture", "HEADER-142 Технический отчёт"),
        )
    )
    return entries
