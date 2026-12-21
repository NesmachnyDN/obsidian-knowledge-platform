"""Small deterministic *test* PDFs, no external generator or fonts."""

from pathlib import Path


def pdf(
    pages: tuple[bytes, ...],
    images: dict[int, tuple[int, int, bytes]] | None = None,
    *,
    page_width: int = 595,
) -> bytes:
    images = images or {}
    image_objects = {page: 4 + 2 * len(pages) + i for i, page in enumerate(images)}
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Count {len(pages)} /Kids [".encode()
        + b" ".join(f"{4 + 2 * n} 0 R".encode() for n in range(len(pages)))
        + b"] >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for n, content in enumerate(pages):
        xobject = f" /XObject << /Im0 {image_objects[n]} 0 R >>".encode() if n in images else b""
        objects.extend(
            [
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_width} 842] ".encode()
                + b"/Resources << /Font << /F1 3 0 R >>"
                + xobject
                + b" >> /Contents "
                + f"{5 + 2 * n} 0 R >>".encode(),
                f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"\nendstream",
            ]
        )
    for width, height, pixels in images.values():
        assert len(pixels) == width * height * 3
        objects.append(
            f"<< /Type /XObject /Subtype /Image /Width {width} /Height {height} "
            f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Length {len(pixels)} >>\nstream\n".encode()
            + pixels
            + b"\nendstream"
        )
    raw = bytearray(b"%PDF-1.4\n")
    offsets = []
    for n, obj in enumerate(objects, 1):
        offsets.append(len(raw))
        raw.extend(f"{n} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(raw)
    raw.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    raw.extend(b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets))
    raw.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return bytes(raw)


def fixtures() -> dict[str, bytes]:
    return {
        "columns-v2.pdf": pdf(
            (
                b"BT /F1 12 Tf 1 0 0 1 50 740 Tm (COLUMN-LEFT-1) Tj "
                b"1 0 0 1 50 710 Tm (Left column evidence) Tj "
                b"1 0 0 1 320 740 Tm (COLUMN-RIGHT-1) Tj "
                b"1 0 0 1 320 710 Tm (Right column evidence) Tj ET",
                b"BT /F1 12 Tf 1 0 0 1 50 740 Tm (PAGE-TWO-42) Tj ET",
            )
        ),
        "blank-v2.pdf": pdf((b"",)),
    }


def materialize(root: Path) -> None:
    for name, raw in fixtures().items():
        with (root / name).open("xb") as stream:
            stream.write(raw)
