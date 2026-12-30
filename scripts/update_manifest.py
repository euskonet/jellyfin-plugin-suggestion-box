#!/usr/bin/env python3
"""Adds a version to manifest.json, the file Jellyfin reads to install and update the plugin.

usage: update_manifest.py <manifest.json> <zip> <url> <changelog>
"""
import datetime
import hashlib
import json
import pathlib
import sys
import zipfile

manifest_path, zip_path, url, changelog = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), *sys.argv[3:5]
plugin = json.loads(pathlib.Path(__file__).with_name("plugin.json").read_text("utf-8"))
plugin["imageUrl"] = "https://raw.githubusercontent.com/euskonet/jellyfin-plugin-suggestion-box/main/docs/icon.png"
meta = json.loads(zipfile.ZipFile(zip_path).read("meta.json"))

old = json.loads(manifest_path.read_text("utf-8")) if manifest_path.exists() else []
versions = [v for p in old for v in p["versions"] if v["version"] != meta["version"]]
versions.append({
    "version": meta["version"],
    "changelog": changelog,
    "targetAbi": meta["targetAbi"],
    "sourceUrl": url,
    "checksum": hashlib.md5(zip_path.read_bytes()).hexdigest(),
    "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
})
plugin["versions"] = sorted(versions, key=lambda v: [int(n) for n in v["version"].split(".")], reverse=True)
manifest_path.write_text(json.dumps([plugin], ensure_ascii=False, indent=2) + "\n", "utf-8")
