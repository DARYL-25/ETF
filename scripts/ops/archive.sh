#!/usr/bin/env bash
# Attaches this run's new holdings snapshots (and raw issuer files, if kept) to the year's archive release,
# so every composition we collected stays retrievable (Data Acquisition Blueprint 3.1 steps 8-9).
# Usage: scripts/ops/archive.sh <asset-name>   (needs GH_TOKEN; SNAPSHOT_DIR and RAW_DIR as set for the job)
set -euo pipefail
name="$1"
tag="holdings-archive-$(date -u +%Y)"
files=()
for d in "${SNAPSHOT_DIR:-}" "${RAW_DIR:-}"; do [ -n "$d" ] && [ -d "$d" ] && [ -n "$(ls -A "$d")" ] && files+=("$d"); done
if [ ${#files[@]} -eq 0 ]; then echo "Nothing new to archive."; exit 0; fi
tar -czf "/tmp/$name.tar.gz" -C / "${files[@]#/}"
gh release view "$tag" >/dev/null 2>&1 || gh release create "$tag" --title "Holdings archive $(date -u +%Y)" --notes "Immutable holdings snapshots and raw source files, one asset per collection run. Index: data/holdings/snapshots.csv.gz (column archive)." --latest=false
gh release upload "$tag" "/tmp/$name.tar.gz" --clobber
echo "Archived to $tag/$name.tar.gz ($(du -h "/tmp/$name.tar.gz" | cut -f1))"
