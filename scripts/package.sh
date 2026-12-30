#!/usr/bin/env bash
# Builds the plugin and packs it for Jellyfin's plugin catalog.
#   scripts/package.sh <X.Y.Z>   ->   dist/suggestion-box_X.Y.Z.0.zip
set -euo pipefail
FULL="$1.0"   # Jellyfin uses four numbers
ABI="12.4.0.0"
cd "$(dirname "$0")/.."
OUT="dist/build"
ZIP="suggestion-box_$FULL.zip"
rm -rf "$OUT" "dist/$ZIP" && mkdir -p "$OUT"
dotnet publish Jellyfin.Plugin.SuggestionBox -c Release -p:AssemblyVersion="$FULL" -p:FileVersion="$FULL" -o "$OUT/publish"
cp "$OUT"/publish/*.dll LICENSE THIRD_PARTY_NOTICES.md "$OUT/"
python3 - "$OUT" "$FULL" "$ABI" <<'PY'
import datetime, json, pathlib, sys
out, version, abi = pathlib.Path(sys.argv[1]), *sys.argv[2:]
meta = json.loads(pathlib.Path("scripts/plugin.json").read_text("utf-8"))
meta |= {
    "version": version,
    "targetAbi": abi,
    "changelog": "",
    "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "status": "Active",
    "autoUpdate": True,
    "assemblies": sorted(p.name for p in out.glob("*.dll")),
}
(out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), "utf-8")
print("Assemblies:", ", ".join(meta["assemblies"]))
PY
rm -rf "$OUT/publish"
(cd "$OUT" && zip -q "../$ZIP" ./*)
rm -rf "$OUT"
echo "dist/$ZIP"
