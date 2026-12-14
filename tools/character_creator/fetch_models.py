import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from hf_assets import fetch

if __name__ == "__main__":
    fetch(ROOT / ".local/creator/weights", json.loads((HERE / "models.json").read_text()))
