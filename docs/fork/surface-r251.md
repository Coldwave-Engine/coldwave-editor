# Model pictures, model paint and the pixel's Why

The model viewer asks `assets.picture` through `engineRead` and the existing Rust
`Session::read` door. The command is allowed because r251 marks it `[read, read-only]`.
It draws the returned PNG, at the size the engine gives. The initial request is
640 × 480, yaw 30°, pitch 20°, with distance left to the engine's framing. An E0412
missing-command answer retains the older-engine explanation. Other refusals remain
errors; a graphics failure is never called an absent capability. Late answers for a
previous file, project or reload are ignored. No host command or generated binding changed.

The model's own paint appears under each part in Assets, the viewer and the Inspector.
These are read-only rows, separate from the Material group's existing overrides. Missing
paint from older engines produces no material readings. The rows show the base colour
and swatch, metal, roughness, glow, cover, cut-out threshold when applicable, both-sided
status and the names of supplied pictures, including embedded names. Supplied pictures
also show their offset, turn in radians and scale; normal and occlusion pictures show
their scale and strength. Unknown cover values remain as supplied. Numeric readings are
rounded to four decimal places, with trailing zeroes removed.

The Why card retains r251's optional top-level `drawn` separately from `hits`. In 3D,
`drawn` names the visible triangle even when the nearest ray hit is an invisible collider.
Its part, primitive, triangle, material, each light's share and explanation, and haze
appear in the card's existing row style. A zero share is shown. The collider, when it is
the first hit, keeps a separate nearest-body row. An omitted `drawn` preserves the older
ray explanation; explicit null says no triangle is drawn. In 2D the existing hits remain
the source of the card, even if an engine also returns `drawn: null`. Long explanations
scroll within the stage. Ordinary selection and cycling through ray hits are unchanged.

## Recorded answers

`e2e/fixtures/studio/surface-r251.json` contains actual r251 answers, not hand-written
examples. Its `made`, `engine`, `scene` and `asked` fields say exactly how it was made.
It uses the existing car test's model files with a camera, a near invisible body, a veil,
a wall, a Sky and two lights. At (480, 270), the nearest body is `body`, but `veil` draws
the triangle. Haze is one of `drawn.light`'s entries. No graphics device is required.
The existing `paint-r251.json` supplies the recorded embedded-picture variant.

Replay from the checkout's root:

```sh
FROST_BIN=path/to/coldwave-0.0.1-r251-macos-arm64/ven   # the r251 release, unpacked anywhere
python3 scripts/record_surface_r251.py "$FROST_BIN" e2e/fixtures/studio/surface-r251.json
```

The script copies fixtures to a temporary directory, sets `FROST_CACHE=off`, and serves
through standard streams alone. It never asks for a port or join file. It asserts the
step and checksum are unchanged after the reads and closes only the process it started.

## Pictures

Capture both a standalone model picture and the Why scene's frame through the same stream recipe:

```sh
python3 scripts/record_surface_r251.py "$FROST_BIN" "$TMPDIR"/surface-r251-pictures.json --pictures
STUDIO_SURFACE_PICTURES="$TMPDIR"/surface-r251-pictures.json STUDIO_SHOTS="$TMPDIR"/surface-r251-shots OPENIDEA_E2E_PORT=4802 CI=1 pnpm exec playwright test e2e/surfaceR251.spec.ts --workers 2 --retries 0
STUDIO_SHOTS="$TMPDIR"/surface-r251-neighbours OPENIDEA_E2E_PORT=4802 CI=1 pnpm exec playwright test e2e/viewer.spec.ts e2e/assetsCooked.spec.ts e2e/inspector3d.spec.ts e2e/pick3d.spec.ts e2e/lookRows.spec.ts --workers 2 --retries 0
COLDWAVE_E2E_THROTTLE=6 OPENIDEA_E2E_PORT=4802 CI=1 pnpm exec playwright test e2e/surfaceR251.spec.ts --repeat-each 6 --workers 1 --retries 0
```

Without `STUDIO_SURFACE_PICTURES`, the new spec uses a one-pixel transport stub for the
model and the existing car picture behind Why. Those runs test the UI, not new engine
rendering. Even with real picture input, the browser's engine is stubbed. The material
readings deliberately use the recorded textured variant, independently of the standalone
picture of the plain model.

Shots are 1442 × 862, dark and light: `surface-model`, `surface-model-missing`,
`surface-model-error`, `surface-inspector-paint`, `surface-assets-paint`, `surface-why`.
Look at both themes before landing.
