from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if not (ROOT / "assets").exists():
    ROOT = Path(sys.executable).resolve().parent

PHOTOS = ROOT / "storage" / "album"
COVERS = PHOTOS / "covers"
PROFILES = ROOT / "storage" / "profiles"
NOTES = ROOT / "sheets" / "html"
PDF = ROOT / "sheets" / "pdf"
VIEWS = ROOT / "views"
STENCIL = ROOT / "sheets" / "templates"
