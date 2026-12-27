"""What the uninstaller needs from the app before its files are gone. See windows/Uninstall.cs and mac/Removal.swift.

    python -m app.leaving backup <file>   saves a copy of everyone's wardrobe there
    python -m app.leaving tailscale       takes back the secure address that the app turned on
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

from . import backup, phone


def save_backup(target: Path) -> None:
    """All of it or nothing: a copy that is cut off must not look like a whole one."""
    made = backup.create()
    part = target.with_name(target.name + ".part")
    try:
        shutil.copyfile(made, part)
        if part.stat().st_size != made.stat().st_size:
            raise OSError("The copy isn't complete.")
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)
        made.unlink(missing_ok=True)


def main(words: list[str]) -> int:
    match words:
        case ["backup", target]:
            save_backup(Path(target))
        case ["tailscale"]:
            phone.turn_off_secure(int(os.environ.get("HEMLINE_PORT", "3000")))
        case _:
            print(__doc__)
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
