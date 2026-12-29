#!/usr/bin/env bash
# Source before using the migrated ESP-IDF. No flash or serial port access.
P4_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.local/p4"
export IDF_PATH="$P4_ROOT/esp-idf-5.5.5" IDF_TOOLS_PATH="$P4_ROOT/espressif"
export IDF_PYTHON_ENV_PATH="$P4_ROOT/pyidf" IDF_TARGET=esp32p4
export ESP_ROM_ELF_DIR="$IDF_TOOLS_PATH/tools/esp-rom-elfs/20241011/"
export PATH="$IDF_PYTHON_ENV_PATH/bin:$IDF_PATH/tools:$IDF_TOOLS_PATH/tools/riscv32-esp-elf/esp-14.2.0_20260121/riscv32-esp-elf/bin:$IDF_TOOLS_PATH/tools/esp32ulp-elf/2.38_20240113/esp32ulp-elf/bin:$PATH"
unset PYTHONPATH
