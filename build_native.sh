#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$ROOT/build"
mkdir -p "$OUT_DIR"

CXX="${CXX:-clang++}"
CXXFLAGS=(
  -std=c++20
  -O3
  -Wall
  -Wextra
  -Wpedantic
  -I"$ROOT/cpp/include"
)

if [[ "$(uname -m)" == "arm64" ]]; then
  CXXFLAGS+=(-mcpu=apple-m1)
else
  CXXFLAGS+=(-mavx2)
fi

"$CXX" "${CXXFLAGS[@]}" \
  "$ROOT/cpp/src/engine.cpp" \
  "$ROOT/cpp/src/native_demo.cpp" \
  -o "$OUT_DIR/native_demo"

"$CXX" "${CXXFLAGS[@]}" \
  "$ROOT/cpp/src/engine.cpp" \
  "$ROOT/cpp/tests/engine_tests.cpp" \
  -o "$OUT_DIR/engine_tests"

echo "Built $OUT_DIR/native_demo"
echo "Built $OUT_DIR/engine_tests"
