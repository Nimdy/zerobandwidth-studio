"""A stand-in for ltx-trainer 1.6.2's scripts/preprocess.py CONFIG (tests only): it reads the dataset file the launcher
wrote, checks every row's media exists, and records what it encoded under preprocessed_data_root, as the vendor's
latents/ and conditions/ folders. It writes the rows it read to encoded.json so a test can read them back."""
import json
import sys
from pathlib import Path

config = json.loads(Path(sys.argv[1]).read_text())
data = config["training_strategy"]["data"]
dataset = Path(data["dataset_file"])
rows = json.loads(dataset.read_text())
for row in rows:
    if not (dataset.parent / row["video"]).is_file():
        raise SystemExit(f"missing media {row['video']}")
root = Path(data["preprocessed_data_root"])
(root / "latents").mkdir(parents=True, exist_ok=True)
(root / "conditions").mkdir(parents=True, exist_ok=True)
# The vendor's layout: one file per item at <folder>/<media path>.pt, the path taken as the row gives it, so a
# "../" path lands outside the folder exactly as it did on the Spark (run 5483ed5d).
for row in rows:
    for folder in ("latents", "conditions"):
        target = root / folder / Path(row["video"]).with_suffix(".pt")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"fake")
(root / "encoded.json").write_text(json.dumps(rows))
print(f"Preprocessed {len(rows)} items", flush=True)
# The real one's last words on the Spark (run c8a213a4): nanobind's leak report, its last line unterminated.
sys.stderr.write("nanobind: leaked 114 functions!\nSee https://nanobind.readthedocs.io/en/latest/refleaks.html")
sys.stderr.flush()
