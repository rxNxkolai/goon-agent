#!/usr/bin/env bash
# Generate build/icon.icns from public/brand/vance-icon-dark.svg (or fallback to PNG).
# Must be run on macOS — uses iconutil + sips, both built-in.
#
# Usage:
#   bash scripts/generate-mac-icons.sh
#
# Inputs:
#   - public/brand/vance-icon-dark.svg (preferred — geometric V-mark vector source)
#     or build/icon.png (1024x1024 raster fallback)
#
# Outputs:
#   - build/icon.icns

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "ERROR: this script must run on macOS (uses iconutil + sips)."
  exit 1
fi

SRC_SVG="public/brand/vance-icon-dark.svg"
SRC_PNG="build/icon-1024.png"
OUT_DIR="build/icon.iconset"
OUT_ICNS="build/icon.icns"

mkdir -p "$OUT_DIR"

# Step 1 — get a 1024x1024 PNG. If we have rsvg-convert, use the SVG;
# otherwise expect a pre-rasterized icon-1024.png next to icon.ico.
if [[ -f "$SRC_SVG" ]] && command -v rsvg-convert >/dev/null 2>&1; then
  rsvg-convert -w 1024 -h 1024 "$SRC_SVG" -o "$SRC_PNG"
fi

if [[ ! -f "$SRC_PNG" ]]; then
  echo "ERROR: need build/icon-1024.png (1024x1024 PNG) to generate .icns."
  echo "  Either install rsvg-convert (brew install librsvg) and re-run,"
  echo "  or rasterize public/brand/vance-icon-dark.svg to build/icon-1024.png manually."
  exit 1
fi

# Step 2 — generate the iconset entries at every required size.
sips -z 16 16     "$SRC_PNG" --out "$OUT_DIR/icon_16x16.png"
sips -z 32 32     "$SRC_PNG" --out "$OUT_DIR/icon_16x16@2x.png"
sips -z 32 32     "$SRC_PNG" --out "$OUT_DIR/icon_32x32.png"
sips -z 64 64     "$SRC_PNG" --out "$OUT_DIR/icon_32x32@2x.png"
sips -z 128 128   "$SRC_PNG" --out "$OUT_DIR/icon_128x128.png"
sips -z 256 256   "$SRC_PNG" --out "$OUT_DIR/icon_128x128@2x.png"
sips -z 256 256   "$SRC_PNG" --out "$OUT_DIR/icon_256x256.png"
sips -z 512 512   "$SRC_PNG" --out "$OUT_DIR/icon_256x256@2x.png"
sips -z 512 512   "$SRC_PNG" --out "$OUT_DIR/icon_512x512.png"
cp "$SRC_PNG" "$OUT_DIR/icon_512x512@2x.png"

# Step 3 — assemble the .icns
iconutil -c icns "$OUT_DIR" -o "$OUT_ICNS"

# Cleanup
rm -rf "$OUT_DIR"

echo "OK — wrote $OUT_ICNS"
ls -lh "$OUT_ICNS"
