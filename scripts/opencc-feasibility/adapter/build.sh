#!/usr/bin/env bash
set -euo pipefail
source_dir=$(realpath "$1")
build_dir=$(realpath -m "$2")
adapter_dir=$(cd "$(dirname "$0")" && pwd)
expected=025f371dc76b598d77384fbdab90c937471844d8
initial_memory=${OPENCC_INITIAL_MEMORY:-16777216}
opt_level=${OPENCC_OPT_LEVEL:--O2}
[[ "$(git -C "$source_dir" rev-parse HEAD)" == "$expected" ]]
[[ -z "$(git -C "$source_dir" status --porcelain)" ]]
emcmake cmake -S "$adapter_dir" -B "$build_dir" -G Ninja \
  -DOPENCC_SOURCE_DIR="$source_dir" -DCMAKE_BUILD_TYPE=Release \
  -DOPENCC_INITIAL_MEMORY="$initial_memory" \
  -DOPENCC_OPT_LEVEL="$opt_level" \
  -DPython3_EXECUTABLE="$(command -v python3)" \
  -DCMAKE_CXX_FLAGS=-fexceptions
cmake --build "$build_dir" --target opencc_browser -j 4
