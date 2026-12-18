"""Run See-through in a capped worker and check the optional sleeve split."""

import os
import runpy
import sys
from pathlib import Path


def preserve_sleeves(split):
    """See-through can mistake joined sleeves for the background of a tight crop."""

    def checked(tag, part):
        pieces = split(tag, part)
        if tag == "handwear" and len(pieces) > 1:
            # Match load_part's alpha threshold. Allow small detached specks to be lost.
            before = part["mask"].sum()
            after = sum((piece["img"][..., 3] > 10).sum() for piece in pieces.values())
            if after < 0.95 * before:
                print("左右拆分丢失衣袖像素，保留完整的手部图层。", flush=True)
                return {tag: part}
        return pieces

    return checked


def main():
    import torch

    limit = int(os.environ["ACRYBIT_GPU_BUDGET_MB"]) * 1024**2
    total = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(0.80, limit / total), 0)
    torch.set_num_threads(4)
    script = Path(sys.argv.pop(1))
    sys.argv[0] = str(script)
    sys.path.append(str(script.parents[1]))
    from utils import inference_utils

    inference_utils.part_lr_split = preserve_sleeves(inference_utils.part_lr_split)
    runpy.run_path(str(script), run_name="__main__")


if __name__ == "__main__":
    main()
