"""Generated PDF scale controls. Original text and placement are the gold oracle."""

from tests.p1b_pdf_fixtures import pdf

BODY_LINES = (
    "Technical specification for a bounded document producer.",
    "Inputs are immutable during each conversion transaction.",
    "Evidence keeps an original page address and word range.",
    "Recoverable failures require a new admitted revision.",
)


def marker(page: int, count: int) -> str:
    text = f"PAGE-{page:04d}"
    if page in (1, count):
        text += " REPEAT-42"
    if page == count:
        text += " LATE-99"
    return text


def content(page: int, count: int) -> bytes:
    lines = (marker(page, count), *BODY_LINES)
    return (
        "BT /F1 12 Tf "
        + " ".join(
            f"1 0 0 1 50 {740 - line * 24} Tm ({text}) Tj" for line, text in enumerate(lines)
        )
        + " ET"
    ).encode()


def raster(width: int, height: int, seed: int) -> bytes:
    """An actual RGB technical illustration: grid and colored traces over a gradient."""
    rows = []
    for y in range(height):
        row = bytearray()
        for x in range(width):
            shade = 160 + (x // 32 + y // 24 + seed) % 80
            if x % 100 < 2 or y % 100 < 2:
                color = (90, 90, 90)
            elif abs(y - (height // 4 + (x * (seed + 2) // 17) % (height // 2))) < 5:
                color = (25, 75, 180)
            else:
                color = (shade, shade, min(255, shade + 16))
            row.extend(color)
        rows.append(row)
    return b"".join(rows)


def document(
    count: int, image_count: int = 0, width: int = 320, height: int = 240, *, seed: int = 0
) -> bytes:
    commands = [content(page, count) for page in range(1, count + 1)]
    images = {}
    for page in range(image_count):
        commands[page] += b" q 400 0 0 280 50 180 cm /Im0 Do Q"
        images[page] = (width, height, raster(width, height, page + seed))
    return pdf(tuple(commands), images)


def image_only() -> bytes:
    return pdf((b"q 400 0 0 280 50 180 cm /Im0 Do Q",), {0: (32, 24, raster(32, 24, 1))})
