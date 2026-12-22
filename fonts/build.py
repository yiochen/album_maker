# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""Fetch the pinned upstream fonts and package them for the app. Run with `uv run fonts/build.py`.

Writes the untouched static TTF files to `fonts/<family>/` (for rendering in Node) and the same
fonts as WOFF2 to `public/fonts/v1/<family>/` (for browsers). The outlines, metrics and tables are
not modified: several families reserve their name under the OFL, so changed versions could not keep it.
"""
import io
import pathlib
import re
import shutil
import urllib.request
import zipfile

from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
TTF_DIR = ROOT / "fonts"
# Files are cached forever by browsers. Change the folder (and FONT_VERSION in src/utils/fonts.ts) with the files.
WEB_DIR = ROOT / "public" / "fonts" / "v1"

REGULAR_TO_BOLD_ITALIC = ["Regular", "Bold", "Italic", "BoldItalic"]
GITHUB_FAMILIES = {
    # folder: (repository, commit or tag, file prefix, styles)
    "arimo": ("googlefonts/arimo", "4a6255f269916ae7ad3fc2706b0935e7621396b8", "Arimo", REGULAR_TO_BOLD_ITALIC),
    "tinos": ("googlefonts/tinos", "3b4482a99b80ea5fc75f187b1be3120a3f5905b3", "Tinos", REGULAR_TO_BOLD_ITALIC),
    "cousine": ("googlefonts/cousine", "c0fbdb438443968c884a5c13f5f9bee916a7f89b", "Cousine", REGULAR_TO_BOLD_ITALIC),
    "gelasio": ("SorkinType/Gelasio", "9228e69b160d79f33950e026293f6e13ba9780d0", "Gelasio", REGULAR_TO_BOLD_ITALIC),
    "playfair-display": ("clauseggers/Playfair-Display", "e9c6c4f96e929d6b39cf13d8349816c4424e4254", "PlayfairDisplay", REGULAR_TO_BOLD_ITALIC),
    "lora": ("cyrealtype/Lora-Cyrillic", "v3.021", "Lora", REGULAR_TO_BOLD_ITALIC),
    "dancing-script": ("googlefonts/DancingScript", "291f87c05206179b6bfd53735a5638b5cc84e3b3", "DancingScript", ["Regular", "Bold"]),
    "caveat": ("googlefonts/caveat", "59745e818ef7973e11e70cb1358d0e902b56c5fc", "Caveat", ["Regular", "Bold"]),
}
INTER_ZIP = "https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip"
# Medium and SemiBold are only for the app's own interface.
INTER_STYLES = [*REGULAR_TO_BOLD_ITALIC, "Medium", "SemiBold"]


def fetch(url: str) -> bytes:
    print("fetch", url)
    with urllib.request.urlopen(url) as response:
        return response.read()


def write_family(folder: str, licence: bytes, files: dict[str, bytes]) -> None:
    for base in (TTF_DIR, WEB_DIR):
        shutil.rmtree(base / folder, ignore_errors=True)
        (base / folder).mkdir(parents=True)
        (base / folder / "OFL.txt").write_bytes(licence)
    for name, data in files.items():
        (TTF_DIR / folder / f"{name}.ttf").write_bytes(data)
        font = TTFont(io.BytesIO(data), recalcTimestamp=False, recalcBBoxes=False)
        version = re.sub(r";.*", "", font["name"].getDebugName(5) or "?")
        font.flavor = "woff2"
        target = WEB_DIR / folder / f"{name}.woff2"
        font.save(target)
        print(f"  {name}: {version}, {len(data) // 1024} KB, {target.stat().st_size // 1024} KB as WOFF2")


def main() -> None:
    archive = zipfile.ZipFile(io.BytesIO(fetch(INTER_ZIP)))
    write_family("inter", archive.read("LICENSE.txt"), {
        f"Inter-{style}": archive.read(f"extras/ttf/Inter-{style}.ttf") for style in INTER_STYLES
    })
    for folder, (repository, revision, prefix, styles) in GITHUB_FAMILIES.items():
        base = f"https://raw.githubusercontent.com/{repository}/{revision}"
        write_family(folder, fetch(f"{base}/OFL.txt"), {
            f"{prefix}-{style}": fetch(f"{base}/fonts/ttf/{prefix}-{style}.ttf") for style in styles
        })


if __name__ == "__main__":
    main()
