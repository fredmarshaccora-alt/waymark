"""List the app's files in sw.js with a version made from their contents.

Run after any change to site/ (py -3.12 tools/stamp.py). Phones fetch the new
version the next time the app opens with a signal.
"""
import hashlib
import json
import re
from pathlib import Path

SITE = Path(__file__).parent.parent / "site"
files = sorted(p for p in SITE.rglob("*") if p.is_file() and p.name != "sw.js" and "LICENSE" not in p.name and not p.name.startswith("."))
digest = hashlib.sha256()
for p in files:
    digest.update(p.relative_to(SITE).as_posix().encode())
    digest.update(p.read_bytes())
names = ["./", *(p.relative_to(SITE).as_posix() for p in files)]
sw = SITE / "sw.js"
text = sw.read_text(encoding="utf-8")
text = re.sub(r"^const VERSION = .*$", lambda _: f"const VERSION = '{digest.hexdigest()[:12]}';", text, flags=re.MULTILINE)
text = re.sub(r"^const FILES = .*$", lambda _: f"const FILES = {json.dumps(names)};", text, flags=re.MULTILINE)
sw.write_text(text, encoding="utf-8", newline="\n")
print(f"{len(names)} files, version {digest.hexdigest()[:12]}")
