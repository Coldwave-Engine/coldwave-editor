"""The app icon: its shapes sit where each platform expects them, and the bundle carries every file."""

import json
import re
import struct
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "branding"))

import make_icons  # noqa: E402
from fork_visuals import ASSETS, plan_visuals  # noqa: E402


def png_size(data: bytes) -> tuple[int, int]:
    return struct.unpack(">2I", data[16:24])


def bounds(path: str) -> tuple[float, float, float, float]:
    numbers = [float(n) for n in re.findall(r"-?\d+\.\d+", path)]
    xs, ys = numbers[0::2], numbers[1::2]
    return min(xs), min(ys), max(xs), max(ys)


class Shapes(unittest.TestCase):
    def test_the_macos_shape_is_apples_grid(self):
        # 824 of 1024, centred across; lifted by the shadow's offset so shape and shadow centre.
        left, top, right, bottom = bounds(make_icons.squircle(make_icons.GRID_SIDE, (100, 90)))
        self.assertAlmostEqual(right - left, 824, delta=0.5)
        self.assertAlmostEqual(bottom - top, 824, delta=0.5)
        self.assertIn('d="M', make_icons.grid_icon())

    def test_each_cut_is_centred_and_takes_the_kits_share_of_the_shape(self):
        for cut, shape in make_icons.CUTS.items():
            x, y, k = make_icons.placement(cut, 824, (100, 90))
            cx, cy = shape["centre"]
            self.assertAlmostEqual(x + cx * k, 100 + 412, delta=0.01, msg=cut)
            self.assertAlmostEqual(y + cy * k, 90 + 412, delta=0.01, msg=cut)
            self.assertAlmostEqual(512 * k, 824 * shape["share"], delta=0.01, msg=cut)

    def test_each_size_takes_the_cut_drawn_for_it(self):
        # The kit draws three cuts and never scales one to do another's job.
        self.assertEqual([make_icons.cut_for(p) for p in (16, 32, 58, 59, 128, 206, 207, 512, 1024)],
                         ["small", "small", "small", "mid", "mid", "mid", "full", "full", "full"])
        for name, pixels in make_icons.DESKTOP_PIXELS.items():
            self.assertIn(make_icons.cut_for(pixels), make_icons.CUTS, name)

    def test_the_mark_is_the_kits_horizon_o_in_cold_colours_only(self):
        # Three parts always: the arc above the line, the arc below it and the blade.
        for cut in make_icons.CUTS:
            drawing = make_icons.plate_icon(cut)
            for part in ("upper", "lower", "blade"):
                self.assertIn(make_icons.CUTS[cut][part], drawing)
        colours = {c.lower() for d in (make_icons.grid_icon(), make_icons.plate_icon()) for c in re.findall(r"#[0-9a-fA-F]{6}", d)}
        self.assertNotIn("#f2364b", colours)
        for colour in colours:
            r, g, b = (int(colour[i : i + 2], 16) for i in (1, 3, 5))
            self.assertLessEqual(r, b, colour)

    def test_the_edge_carries_no_light_of_its_own(self):
        # The system lights every icon's edge; one drawn in as well shows as a shine.
        for drawing in (make_icons.grid_icon(), make_icons.plate_icon()):
            self.assertNotIn("stroke", drawing)

    def test_the_gradient_is_never_filtered(self):
        # A filter over the gradient rounds its dark shades into bands: the shadow is a copy.
        for drawing in (make_icons.grid_icon(), make_icons.plate_icon()):
            for element in re.findall(r"<path [^>]*>", drawing):
                if 'fill="url(#ink)"' in element:
                    self.assertNotIn("filter=", element)


class Files(unittest.TestCase):
    def test_the_layered_icon_names_only_files_it_has(self):
        folder = ASSETS / "app-icon" / "AppIcon.icon"
        document = json.loads((folder / "icon.json").read_text(encoding="utf-8"))
        names = [layer["image-name"] for group in document["groups"] for layer in group["layers"]]
        self.assertEqual(sorted(names), ["blade.svg", "ring.svg"])
        for name in names:
            self.assertTrue((folder / "Assets" / name).is_file(), name)

    def test_the_sources_are_what_the_generator_writes(self):
        folder = ASSETS / "app-icon"
        self.assertEqual((folder / "macos-grid.svg").read_text(encoding="utf-8"), make_icons.grid_icon())
        self.assertEqual((folder / "plate.svg").read_text(encoding="utf-8"), make_icons.plate_icon())
        for cut in ("mid", "small"):
            for kind, draw in (("macos-grid", make_icons.grid_icon), ("plate", make_icons.plate_icon)):
                self.assertEqual((folder / f"{kind}-{cut}.svg").read_text(encoding="utf-8"), draw(cut))

    def test_the_release_bundle_names_every_icon_and_the_branding_step_brings_each(self):
        release = json.loads((ROOT / "src-tauri" / "tauri.release.conf.json").read_text(encoding="utf-8"))
        named = release["bundle"]["icon"]
        self.assertIn("icons/Assets.car", named)
        self.assertIn("icons/icon.icns", named, "the fallback before macOS 26, and a development build's Dock")
        copied = {path for path in plan_visuals(Path("/nonexistent-root"))}
        for path in named:
            self.assertIn("src-tauri/" + path, copied)
            self.assertTrue((ASSETS / "icons" / Path(path).name).is_file(), path)

    def test_the_catalogue_holds_an_app_icon(self):
        data = (ASSETS / "icons" / "Assets.car").read_bytes()
        self.assertEqual(data[:4], b"BOMS")
        self.assertIn(b"AppIcon", data)

    def test_the_macos_icon_has_every_size(self):
        data = (ASSETS / "icons" / "icon.icns").read_bytes()
        self.assertEqual(data[:4], b"icns")
        kinds, at = set(), 8
        while at < len(data):
            kind, length = data[at : at + 4], struct.unpack(">I", data[at + 4 : at + 8])[0]
            kinds.add(kind)
            at += length
        self.assertTrue({b"ic04", b"ic05", b"ic11", b"ic12", b"ic07", b"ic13", b"ic08", b"ic14", b"ic09", b"ic10"} <= kinds, kinds)

    def test_the_windows_and_linux_images_are_their_sizes(self):
        for name, size in (("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)):
            self.assertEqual(png_size((ASSETS / "icons" / name).read_bytes()), (size, size), name)
        ico = (ASSETS / "icons" / "icon.ico").read_bytes()
        count = struct.unpack("<H", ico[4:6])[0]
        sizes = {ico[6 + 16 * i] or 256 for i in range(count)}
        self.assertTrue({16, 32, 48, 256} <= sizes, sizes)


if __name__ == "__main__":
    unittest.main()
