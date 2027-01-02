# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""Fetch the pinned upstream fonts and package them for the app. Run with `uv run fonts/build.py`.

Writes the untouched static TTF files to `fonts/<family>/` (for rendering in Node) and the same
fonts as WOFF2 to `public/fonts/v1/<family>/` (for browsers). Chinese fonts are large, so they are
only stored as WOFF2, which Node can read too, with a tiny file that shows their name in the font picker. The outlines, metrics and tables are
not modified: several families reserve their name under the OFL, so changed versions could not keep it.
The emoji font, which does not, goes without its second set of drawings.

Also writes `src/utils/fontCoverage.json`, which says what characters each font has.
"""
import io
import json
import pathlib
import re
import shutil
import urllib.request
import zipfile

from fontTools import subset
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

GOOGLE_FONTS = "https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl"
# None of these reserves its name, so the preview files may leave out characters.
CHINESE_FAMILIES = {
    # folder: (folder in google/fonts, file prefix, label in src/utils/fonts.ts)
    "lxgw-marker-gothic": ("lxgwmarkergothic", "LXGWMarkerGothic", "漫黑"),
    "lxgw-wenkai": ("lxgwwenkaitc", "LXGWWenKaiTC", "文楷"),
    "wdxl-lubrifont": ("wdxllubrifontsc", "WDXLLubrifontSC", "滑油字"),
    "zcool-kuaile": ("zcoolkuaile", "ZCOOLKuaiLe", "快乐体"),
    "zcool-xiaowei": ("zcoolxiaowei", "ZCOOLXiaoWei", "小薇体"),
    "long-cang": ("longcang", "LongCang", "龙藏体"),
    "ma-shan-zheng": ("mashanzheng", "MaShanZheng", "马善政楷书"),
    "zhi-mang-xing": ("zhimangxing", "ZhiMangXing", "志莽行书"),
}

# Not the commit of the other fonts: this is the last one that changed the emoji.
EMOJI_SOURCE = "https://raw.githubusercontent.com/google/fonts/beac00e60be3fc036dcac3f79923dc9445c14547/ofl/notocoloremoji"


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


def write_chinese_family(folder: str, licence: bytes, name: str, data: bytes, label: str) -> None:
    target = WEB_DIR / "zh" / folder
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    (target / "OFL.txt").write_bytes(licence)
    font = TTFont(io.BytesIO(data), recalcTimestamp=False, recalcBBoxes=False)
    version = re.sub(r";.*", "", font["name"].getDebugName(5) or "?")
    font.flavor = "woff2"
    font.save(target / f"{name}-Regular.woff2")
    preview = TTFont(io.BytesIO(data), recalcTimestamp=False)
    subsetter = subset.Subsetter()
    subsetter.populate(text=label)
    subsetter.subset(preview)
    preview.flavor = "woff2"
    preview.save(target / f"{name}-Preview.woff2")
    sizes = [(target / f"{name}-{kind}.woff2").stat().st_size // 1024 for kind in ("Regular", "Preview")]
    print(f"  {name}: {version}, {sizes[0]} KB as WOFF2, {sizes[1]} KB preview")


def write_emoji(licence: bytes, data: bytes) -> None:
    target = WEB_DIR / "emoji"
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    (target / "OFL.txt").write_bytes(licence)
    font = TTFont(io.BytesIO(data), recalcTimestamp=False, recalcBBoxes=False)
    version = re.sub(r";.*", "", font["name"].getDebugName(5) or "?")
    # The same drawings again, ten times as large, for browsers without COLRv1. Those use their own emoji.
    del font["SVG "]
    font.flavor = "woff2"
    file = target / "NotoColorEmoji-Regular.woff2"
    font.save(file)
    print(f"  NotoColorEmoji: {version}, {file.stat().st_size // 1024} KB as WOFF2")


def read_characters(file: str) -> set[int]:
    return set(TTFont(WEB_DIR / f"{file}.woff2", lazy=True).getBestCmap())


def to_ranges(characters: set[int]) -> list[int]:
    """Pairs of numbers: how many characters to skip since the last range, and how many follow."""
    ranges: list[int] = []
    end = 0
    for code in sorted(characters):
        if ranges and code == end:
            ranges[-1] += 1
        else:
            ranges += [code - end, 1]
        end = code + 1
    return ranges


def write_coverage() -> None:
    """Which characters each font has, in all of its styles. The app and its server choose fallback fonts with it."""
    families: dict[str, set[int]] = {}
    for file in sorted(str(file.relative_to(WEB_DIR).with_suffix("")) for file in WEB_DIR.rglob("*.woff2")):
        name, style = file.rsplit("-", 1)
        if style == "Preview":
            continue
        characters = read_characters(file)
        families[name] = families.get(name, characters) & characters
    target = ROOT / "src" / "utils" / "fontCoverage.json"
    target.write_text(json.dumps({name: to_ranges(characters) for name, characters in families.items()}, separators=(",", ":")) + "\n")
    print(f"  {target.name}: {target.stat().st_size // 1024} KB")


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

    for folder, (source, prefix, label) in CHINESE_FAMILIES.items():
        base = f"{GOOGLE_FONTS}/{source}"
        write_chinese_family(folder, fetch(f"{base}/OFL.txt"), prefix, fetch(f"{base}/{prefix}-Regular.ttf"), label)

    write_emoji(fetch(f"{EMOJI_SOURCE}/OFL.txt"), fetch(f"{EMOJI_SOURCE}/NotoColorEmoji-Regular.ttf"))
    write_coverage()


if __name__ == "__main__":
    main()
