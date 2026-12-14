#!/usr/bin/env bash
# Kompilasi & jalankan unit test HydroCore memakai g++ (tanpa PlatformIO).
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .build
g++ -std=c++17 -Wall -Wextra -Werror -O1 \
  -I test/host -I lib/HydroCore/src \
  lib/HydroCore/src/*.cpp test/test_hydrocore/test_main.cpp \
  -o .build/test_hydrocore
./.build/test_hydrocore
