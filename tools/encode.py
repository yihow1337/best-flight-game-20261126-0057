"""encode.py — turn the raw 1280x720 captures into the entry's screenshots.

    python3 tools/encode.py --raw /tmp/fgshots --out screenshots [--thumbs /tmp/fgshots/thumbs]

The bounty wants 3 or 4 images, each at most 256 KiB, long side at most 1280 and short side at
least 480. A 1280x720 frame already fits that box, so nothing is cropped or resized: the quality is
stepped down until the file fits, which keeps the HUD's thin green strokes as sharp as possible.
Thumbnails are written alongside at 25% so the cover can be checked for legibility at the size a
contact sheet shows it.
"""

import argparse
import io
from pathlib import Path

from PIL import Image

# screenshots/ sorts by name, and the first by name is the cover the judge sees large.
ORDER = [
    ("cover", "01-cover-gate-run.jpg"),
    ("cockpit", "02-cockpit-panel.jpg"),
    ("approach", "03-final-approach-07.jpg"),
    ("landing", "04-landing-roll-07.jpg"),
]

MAX_BYTES = 256 * 1024
LONG_SIDE = 1280
SHORT_SIDE = 480


def encode(image: Image.Image, max_bytes: int) -> bytes:
    """The best JPEG of this frame that fits the cap, trying the highest quality first."""
    for quality in (96, 94, 92, 90, 87, 84, 80, 76, 72, 68, 62, 56, 50):
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=quality, subsampling=0, optimize=True, progressive=True)
        data = buffer.getvalue()
        if len(data) <= max_bytes:
            return data, quality
    return data, quality


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", default="/tmp/fgshots")
    parser.add_argument("--out", default="screenshots")
    parser.add_argument("--thumbs", default="")
    args = parser.parse_args()

    raw_dir = Path(args.raw)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    thumbs = Path(args.thumbs) if args.thumbs else None
    if thumbs:
        thumbs.mkdir(parents=True, exist_ok=True)

    for stale in out_dir.glob("*"):
        if stale.is_file():
            stale.unlink()

    problems = 0
    for shot, name in ORDER:
        source = raw_dir / f"raw-{shot}.png"
        if not source.exists():
            print(f"  MISSING  {source}")
            problems += 1
            continue
        image = Image.open(source).convert("RGB")
        width, height = image.size
        if max(width, height) > LONG_SIDE or min(width, height) < SHORT_SIDE:
            scale = min(LONG_SIDE / max(width, height), 1.0)
            image = image.resize((round(width * scale), round(height * scale)), Image.LANCZOS)
            width, height = image.size
        data, quality = encode(image, MAX_BYTES)
        target = out_dir / name
        target.write_bytes(data)
        ok = len(data) <= MAX_BYTES and max(width, height) <= LONG_SIDE and min(width, height) >= SHORT_SIDE
        print(f"  {'ok  ' if ok else 'BAD '} {name:34s} {width}x{height}  {len(data):7d} bytes  q{quality}")
        if not ok:
            problems += 1
        if thumbs:
            small = image.resize((width // 4, height // 4), Image.LANCZOS)
            small.save(thumbs / f"thumb-{shot}.png")

    # The contact sheet the judge actually sees: the cover large, the rest small beneath it.
    if thumbs:
        sheet = Image.new("RGB", (768, 660), (16, 18, 22))
        cover = Image.open(out_dir / ORDER[0][1]).convert("RGB").resize((768, 432), Image.LANCZOS)
        sheet.paste(cover, (0, 0))
        for i, (_, name) in enumerate(ORDER[1:]):
            small = Image.open(out_dir / name).convert("RGB").resize((250, 141), Image.LANCZOS)
            sheet.paste(small, (6 + i * 256, 446))
        sheet.save(thumbs / "contact-sheet.png")
        print(f"  contact sheet -> {thumbs / 'contact-sheet.png'}")

    print("all screenshots within the gate's limits" if problems == 0 else f"{problems} problem(s)")
    return 0 if problems == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
