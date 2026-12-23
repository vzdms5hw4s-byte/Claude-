#!/bin/sh
# Haalt MediaPipe (npm) en het gezichtsmodel (Google) op in vendor/. Die 18 MB staat niet in git.
set -eu
cd "$(dirname "$0")"
mkdir -p vendor
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tarball=$(cd "$tmp" && npm pack -s @mediapipe/tasks-vision@1.5.0)
tar xzf "$tmp/$tarball" -C "$tmp"
cp "$tmp/package/LICENSE" "$tmp/package/vision_bundle.mjs" "$tmp/package/wasm/vision_wasm_internal.js" "$tmp/package/wasm/vision_wasm_internal.wasm" vendor/
curl -fsS -o vendor/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
chmod 644 vendor/*
sha256sum -c vendor.sha256
