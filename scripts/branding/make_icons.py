#!/usr/bin/env python3
"""Draws the app icon for every platform from one set of shapes, and writes the files the
bundler takes into scripts/branding/icons (the branding step copies them to src-tauri/icons).

    python3 scripts/branding/make_icons.py            write the sources and every icon
    python3 scripts/branding/make_icons.py --sources  write only the SVG sources and AppIcon.icon

What each platform gets:

The shapes are the Coldwave logo kit's Horizon O: the O cut by the horizon, a heavy arc above
the line, a light arc below and the blade between. The kit draws it in three cuts, each for a
range of sizes and never scaled to do another's job; every image here takes the cut drawn for the
size of its ring (see `cut_for`).

- macOS: AppIcon.icon (layers for the system's glass: the ink background as the icon's fill,
  the two arcs and the blade above it), compiled by Xcode's actool into icons/Assets.car. The
  app's Info.plist names it (CFBundleIconName), and macOS 11 and later draw the icon from it:
  macOS 26 and later from its layers (the system draws the shape, its edge and its light),
  earlier releases from the flat images actool renders from the same file.
- icons/icon.icns, drawn on Apple's grid: the 824 point rounded square (continuous corners)
  centred on the 1024 canvas, with its shadow. The fallback the Info.plist also names
  (CFBundleIconFile), and the picture a development build sets as its icon while it runs (the
  Dock, the app switcher).
- Windows and Linux: icon.ico, the PNGs and the Store logos, a rounded square that nearly fills
  its canvas, since nothing frames it there.

The tools are the ones the build already uses: the app's own `tauri icon` (rasterises the SVGs
and packs the .icns and .ico) and Xcode's actool (needs Xcode 26 or later). Nothing is fetched.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
ICONS = HERE / "icons"
SOURCE = HERE / "app-icon"
CANVAS = 1024

# The kit's palette (USAGE.md and horizon_appicon.svg): cold only. The tile runs from slate to
# near-black with a cold light from its top; the mark runs from white to ice.
INK_TOP = "#18232f"
INK_BOTTOM = "#090d12"
TILE_LIGHT = "#3a5166"
MARK_TOP = "#f6fbfd"
MARK_FOOT = "#b3cedc"
# The layers of the layered icon are flat: the system lights them. The kit's favicon ice.
LAYER = "#e3eff5"

# The three cuts, in the kit's 512 units: the arc above the line, the arc below it and the blade,
# the point the cut is centred on, and how much of the shape's side the 512 box takes (the kit's
# app icon, its small app icon and its favicon).
CUTS = {
    "full": {
        "upper": "M256,66 A190,190 0 0 1 444.7,234 L382.1,234 A128,128 0 0 0 256,128 L256,66 Z "
        "M256,66 A190,190 0 0 0 67.3,234 L129.9,234 A128,128 0 0 1 256,128 L256,66 Z",
        "lower": "M444.7,278 A190,190 0 0 1 256,446 L256,446 L256,424 A168,168 0 0 0 422.6,278 Z "
        "M67.3,278 A190,190 0 0 0 256,446 L256,446 L256,424 A168,168 0 0 1 89.4,278 Z",
        "blade": "M22,256 Q256,240 490,256 Q256,272 22,256 Z",
        "centre": (256, 256),
        "share": 0.6239,
        "top": 66,
        "foot": 446,
    },
    "mid": {
        "upper": "M256,60 A196,196 0 0 1 450.3,230 L387.5,230 A134,134 0 0 0 256,122 L256,60 Z "
        "M256,60 A196,196 0 0 0 61.7,230 L124.5,230 A134,134 0 0 1 256,122 L256,60 Z",
        "lower": "M450.3,282 A196,196 0 0 1 256,452 L256,452 L256,416 A160,160 0 0 0 413.9,282 Z "
        "M61.7,282 A196,196 0 0 0 256,452 L256,452 L256,416 A160,160 0 0 1 98.1,282 Z",
        "blade": "M26,247 L486,247 L486,265 L26,265 Z",
        "centre": (256, 256),
        "share": 0.7350,
        "top": 60,
        "foot": 452,
    },
    "small": {
        "upper": "M256,56 A216,216 0 0 1 466.6,224 L379,224 A132,132 0 0 0 256,140 L256,56 Z "
        "M256,56 A216,216 0 0 0 45.4,224 L133,224 A132,132 0 0 1 256,140 L256,56 Z",
        "lower": "M466.6,320 A216,216 0 0 1 256,488 L256,488 L256,436 A164,164 0 0 0 412.8,320 Z "
        "M45.4,320 A216,216 0 0 0 256,488 L256,488 L256,436 A164,164 0 0 1 99.2,320 Z",
        "blade": "M8,256 L504,256 L504,288 L8,288 Z",
        "centre": (256, 272),
        "share": 0.86,
        "top": 56,
        "foot": 488,
    },
}


def cut_for(pixels: int) -> str:
    """The cut an image `pixels` a side takes: the small cut up to 58 px (its ring 16 to 32 px is
    what it is drawn for), the mid cut up to 206 px, the full cut from 207 px (a ring of 96 and up)."""
    if pixels < 59:
        return "small"
    return "mid" if pixels < 207 else "full"


# Apple's grid: the shape is 824 of 1024, and its corners follow a superellipse of this exponent.
GRID_SIDE = 824
SQUIRCLE_EXPONENT = 5.0
# Windows and Linux: a rounded square that leaves this much of the canvas around it.
PLATE_MARGIN = 0.03


def placement(cut: str, side: float, origin: tuple[float, float]) -> tuple[float, float, float]:
    """Where a cut sits on a square `side` wide at `origin`: its translation and scale, centred."""
    shape = CUTS[cut]
    scale = side * shape["share"] / 512
    cx, cy = shape["centre"]
    return origin[0] + side / 2 - cx * scale, origin[1] + side / 2 - cy * scale, scale


def polygon(points) -> str:
    return "M" + " L".join(f"{x:.2f},{y:.2f}" for x, y in points) + " Z"


def squircle(side: float, origin: tuple[float, float], steps: int = 720) -> str:
    """A superellipse |x|^n + |y|^n = 1 filling the square: the continuous-corner rounded square."""
    n = SQUIRCLE_EXPONENT
    r = side / 2
    cx, cy = origin[0] + r, origin[1] + r
    points = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        points.append((cx + r * math.copysign(abs(c) ** (2 / n), c), cy + r * math.copysign(abs(s) ** (2 / n), s)))
    return polygon(points)


def mark(cut: str, side: float, origin: tuple[float, float]) -> str:
    """The cut's three shapes as SVG elements, shaded from white at the top of the ring to ice."""
    shape = CUTS[cut]
    x, y, k = placement(cut, side, origin)
    return (
        f'<linearGradient id="mark" gradientUnits="userSpaceOnUse" x1="0" y1="{shape["top"]}" x2="0" '
        f'y2="{shape["foot"]}"><stop offset="0" stop-color="{MARK_TOP}"/>'
        f'<stop offset="1" stop-color="{MARK_FOOT}"/></linearGradient>'
        f'<g transform="translate({x:.2f},{y:.2f}) scale({k:.5f})" fill="url(#mark)">'
        f'<path d="{shape["upper"]}"/><path d="{shape["lower"]}"/><path d="{shape["blade"]}"/></g>'
    )


def ink(side: float, origin: tuple[float, float]) -> str:
    """The background's gradient, from the top of the shape to its foot, and the kit's cold light
    falling from the middle of its top edge."""
    return (
        f'<linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="0" y1="{origin[1]:.2f}" x2="0" '
        f'y2="{origin[1] + side:.2f}"><stop offset="0" stop-color="{INK_TOP}"/>'
        f'<stop offset="1" stop-color="{INK_BOTTOM}"/></linearGradient>'
        f'<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="{origin[0] + side / 2:.2f}" '
        f'cy="{origin[1]:.2f}" r="{side * 0.9:.2f}"><stop offset="0" stop-color="{TILE_LIGHT}" stop-opacity="0.55"/>'
        f'<stop offset="1" stop-color="{TILE_LIGHT}" stop-opacity="0"/></radialGradient>'
    )


# A grain too faint to see as such: the background's gradient spans few shades over many pixels,
# and without it those shades stand in bands.
GRAIN = (
    '<filter id="grain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'
    '<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="noise"/>'
    '<feColorMatrix in="noise" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.05 0"/>'
    "</filter>"
)


def svg(body: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{CANVAS}" height="{CANVAS}" '
        f'viewBox="0 0 {CANVAS} {CANVAS}">{body}</svg>\n'
    )


def grid_icon(cut: str = "full") -> str:
    """icon.icns: the shape on Apple's grid with the system's shadow beneath it."""
    side = GRID_SIDE
    at = ((CANVAS - side) / 2, (CANVAS - side) / 2 - 10)
    shape = squircle(side, at)
    return svg(
        "<defs>"
        + ink(side, at)
        + '<filter id="shadow" x="-10%" y="-10%" width="120%" height="125%" color-interpolation-filters="sRGB">'
        '<feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity="0.3"/></filter>'
        + f'<clipPath id="shape"><path d="{shape}"/></clipPath>'
        + GRAIN
        + "</defs>"
        # The shadow comes from a copy of the shape, so the gradient itself is never filtered
        # (filtering it rounds its dark shades into bands).
        + f'<path d="{shape}" fill="#000" filter="url(#shadow)"/>'
        + f'<path d="{shape}" fill="url(#ink)"/>'
        + f'<g clip-path="url(#shape)"><rect width="{CANVAS}" height="{CANVAS}" filter="url(#grain)"/>'
        + f'<rect width="{CANVAS}" height="{CANVAS}" fill="url(#light)"/>'
        + mark(cut, side, at)
        # No light of its own on the edge: the system adds its own, and a second reads as a shine.
        + "</g>"
    )


def plate_icon(cut: str = "full") -> str:
    """Windows and Linux: the shape nearly filling its canvas."""
    side = CANVAS * (1 - 2 * PLATE_MARGIN)
    at = (CANVAS * PLATE_MARGIN, CANVAS * PLATE_MARGIN)
    shape = squircle(side, at)
    return svg(
        "<defs>"
        + ink(side, at)
        + f'<clipPath id="shape"><path d="{shape}"/></clipPath>'
        + GRAIN
        + "</defs>"
        + f'<path d="{shape}" fill="url(#ink)"/>'
        + f'<g clip-path="url(#shape)"><rect width="{CANVAS}" height="{CANVAS}" filter="url(#grain)"/>'
        + f'<rect width="{CANVAS}" height="{CANVAS}" fill="url(#light)"/>'
        + mark(cut, side, at)
        + "</g>"
    )


def layer(cut: str, *parts: str) -> str:
    """Shapes of the mark on the full-bleed canvas, a flat fill: the system lights them."""
    x, y, k = placement(cut, CANVAS, (0, 0))
    paths = "".join(f'<path d="{CUTS[cut][part]}"/>' for part in parts)
    return svg(f'<g transform="translate({x:.2f},{y:.2f}) scale({k:.5f})" fill="{LAYER}">{paths}</g>')


def srgb(hex_colour: str) -> str:
    r, g, b = (int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return f"srgb:{r:.5f},{g:.5f},{b:.5f},1.00000"


def icon_composer(folder: Path) -> None:
    """AppIcon.icon: the ink as the icon's fill, the two arcs as one glass group, the blade above.

    One drawing serves every size the system draws it at, so it is the full cut."""
    if folder.exists():
        shutil.rmtree(folder)
    assets = folder / "Assets"
    assets.mkdir(parents=True)
    (assets / "ring.svg").write_text(layer("full", "upper", "lower"), encoding="utf-8")
    (assets / "blade.svg").write_text(layer("full", "blade"), encoding="utf-8")
    document = {
        "fill": {"linear-gradient": [srgb(INK_TOP), srgb(INK_BOTTOM)]},
        "groups": [
            {
                "layers": [{"image-name": "blade.svg", "name": "blade"}],
                "shadow": {"kind": "neutral", "opacity": 0.5},
                "translucency": {"enabled": False, "value": 0.5},
            },
            {
                "layers": [{"image-name": "ring.svg", "name": "ring"}],
                "shadow": {"kind": "neutral", "opacity": 0.5},
                "translucency": {"enabled": False, "value": 0.5},
            },
        ],
        "supported-platforms": {"squares": ["macOS"]},
    }
    (folder / "icon.json").write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    # In the repository's own format, so the gate's format check passes on what is written.
    oxfmt = ROOT / "node_modules" / ".bin" / "oxfmt"
    if oxfmt.exists():
        subprocess.run([str(oxfmt), str(folder / "icon.json")], check=True, cwd=ROOT, capture_output=True)


def source_name(kind: str, cut: str) -> str:
    """The source of one cut: macos-grid.svg and plate.svg are the full cut, the others named by theirs."""
    return f"{kind}.svg" if cut == "full" else f"{kind}-{cut}.svg"


def write_sources() -> None:
    SOURCE.mkdir(exist_ok=True)
    for cut in CUTS:
        (SOURCE / source_name("macos-grid", cut)).write_text(grid_icon(cut), encoding="utf-8")
        (SOURCE / source_name("plate", cut)).write_text(plate_icon(cut), encoding="utf-8")
    icon_composer(SOURCE / "AppIcon.icon")


def run(command: list[str], **kwargs) -> None:
    print("+", " ".join(command), flush=True)
    subprocess.run(command, check=True, **kwargs)


def tauri_icon(source: Path, out: Path, sizes: list[int] | None = None) -> None:
    tauri = ROOT / "node_modules" / ".bin" / "tauri"
    if not tauri.exists():
        sys.exit("node_modules/.bin/tauri is missing: run ./coldwave install first")
    only = ["--png", ",".join(str(size) for size in sizes)] if sizes else []
    run([str(tauri), "icon", str(source), "--output", str(out), *only], cwd=ROOT, stdin=subprocess.DEVNULL)


# The images of a macOS .icns, by the name iconutil gives each: (name, pixels).
ICONSET = [
    ("icon_16x16", 16), ("icon_16x16@2x", 32), ("icon_32x32", 32), ("icon_32x32@2x", 64),
    ("icon_128x128", 128), ("icon_128x128@2x", 256), ("icon_256x256", 256), ("icon_256x256@2x", 512),
    ("icon_512x512", 512), ("icon_512x512@2x", 1024),
]


def by_cut(kind: str, sizes, work: Path) -> dict[int, Path]:
    """Each size drawn by `tauri icon` from the source of the cut it takes: size -> its PNG."""
    drawn = {}
    for cut in CUTS:
        mine = sorted({pixels for pixels in sizes if cut_for(pixels) == cut})
        if mine:
            tauri_icon(SOURCE / source_name(kind, cut), work / f"{kind}-{cut}", mine)
            drawn.update({pixels: work / f"{kind}-{cut}" / f"{pixels}x{pixels}.png" for pixels in mine})
    return drawn


def macos_icns(work: Path, out: Path) -> None:
    """Each size drawn from the SVG of its cut, packed by iconutil, which keeps every colour (tauri
    icon's own packing cuts them down, and the background's gradient comes out in bands)."""
    drawn = by_cut("macos-grid", {pixels for _, pixels in ICONSET}, work)
    iconset = work / "icon.iconset"
    iconset.mkdir()
    for name, pixels in ICONSET:
        shutil.copyfile(drawn[pixels], iconset / f"{name}.png")
    run(["iconutil", "--convert", "icns", str(iconset), "--output", str(out)])


def compile_assets_car(icon: Path, out: Path) -> None:
    """actool turns AppIcon.icon into the asset catalogue the app's Info.plist names."""
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        shutil.copytree(icon, work / "AppIcon.icon")
        compiled = work / "out"
        compiled.mkdir()
        run(
            [
                "xcrun", "actool", str(work / "AppIcon.icon"), "--compile", str(compiled),
                "--output-format", "human-readable-text", "--notices", "--warnings", "--errors",
                "--output-partial-info-plist", str(work / "partial.plist"), "--app-icon", "AppIcon",
                "--include-all-app-icons", "--enable-on-demand-resources", "NO", "--development-region", "en",
                "--target-device", "mac", "--minimum-deployment-target", "11.0", "--platform", "macosx",
            ],
            stdin=subprocess.DEVNULL,
        )
        shutil.copyfile(compiled / "Assets.car", out)


# What the bundler and the branding step take; the rest of what tauri icon makes (iOS, Android) is
# not built here.
DESKTOP = [
    "32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico", "StoreLogo.png",
    "Square30x30Logo.png", "Square44x44Logo.png", "Square71x71Logo.png", "Square89x89Logo.png",
    "Square107x107Logo.png", "Square142x142Logo.png", "Square150x150Logo.png", "Square284x284Logo.png",
    "Square310x310Logo.png",
]


# The pixels of each desktop PNG, so each takes the cut drawn for its size.
DESKTOP_PIXELS = {"32x32.png": 32, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512, "StoreLogo.png": 50}
DESKTOP_PIXELS.update({f"Square{n}x{n}Logo.png": n for n in (30, 44, 71, 89, 107, 142, 150, 284, 310)})
# The images of the Windows .ico, each a PNG.
ICO_SIZES = [16, 24, 32, 48, 64, 256]


def pack_ico(drawn: dict[int, Path], out: Path) -> None:
    """The .ico from each size's own PNG (tauri icon packs one drawing at every size)."""
    images = [drawn[pixels].read_bytes() for pixels in ICO_SIZES]
    at = 6 + 16 * len(images)
    entries = b""
    for pixels, data in zip(ICO_SIZES, images):
        entries += struct.pack("<4B2H2I", pixels % 256, pixels % 256, 0, 0, 1, 32, len(data), at)
        at += len(data)
    out.write_bytes(struct.pack("<3H", 0, 1, len(images)) + entries + b"".join(images))


def write_icons() -> None:
    assert set(DESKTOP_PIXELS) == set(DESKTOP) - {"icon.ico"}
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        drawn = by_cut("plate", set(DESKTOP_PIXELS.values()) | set(ICO_SIZES), work)
        for name, pixels in DESKTOP_PIXELS.items():
            shutil.copyfile(drawn[pixels], ICONS / name)
        pack_ico(drawn, ICONS / "icon.ico")
        macos_icns(work, ICONS / "icon.icns")
    compile_assets_car(SOURCE / "AppIcon.icon", ICONS / "Assets.car")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--sources", action="store_true", help="write only the SVG sources and AppIcon.icon")
    args = parser.parse_args()
    write_sources()
    if not args.sources:
        write_icons()


if __name__ == "__main__":
    main()
