"""Apply a per-process allocator cap before invoking unmodified See-through."""

import os
import runpy
import sys
from pathlib import Path

import torch

limit = int(os.environ["ACRYBIT_GPU_BUDGET_MB"]) * 1024**2
total = torch.cuda.get_device_properties(0).total_memory
torch.cuda.set_per_process_memory_fraction(min(0.80, limit / total), 0)
torch.set_num_threads(4)
script = Path(sys.argv.pop(1))
sys.argv[0] = str(script)
runpy.run_path(str(script), run_name="__main__")
