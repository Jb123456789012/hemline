"""Saves every wardrobe to one file, and puts it back.

A backup holds the clothes, photos, looks and plans of everyone in the app. API keys, the password and
the settings that belong to this PC stay out of it, so the file is safe to keep somewhere else.
"""
from __future__ import annotations

import json
import re
import secrets
import shutil
import sqlite3
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

from sqlalchemy import create_engine

from .language import later, t
from . import config
from .db import Base, bring_up_to_date, engine

FORMAT = 1
BACKUPS_DIR = config.DATA_DIR / "backups"
_FOLDERS = ("items", "user_photos", "tryon_renders")
_PICTURE = re.compile(rf"storage/({'|'.join(_FOLDERS)})/[\w-][\w.-]*")
_SHARED_SETTINGS = ("weatherLat", "weatherLon", "weatherLocationName", "tempUnit")
_SETTINGS = "AppSettings"
_UPLOAD = re.compile(r"[0-9a-f]{32}")
NOT_A_BACKUP = later("That file isn't a Hemline backup.")
NO_ROOM = later("There isn't enough free disk space on the computer for that backup.")


class BackupError(RuntimeError):
    pass


def _copy_database(target: Path) -> None:
    with closing(sqlite3.connect(config.DB_PATH)) as source, closing(sqlite3.connect(target)) as copy:
        source.backup(copy)


def _work_folder() -> tempfile.TemporaryDirectory[str]:
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    return tempfile.TemporaryDirectory(dir=BACKUPS_DIR, prefix="working-", ignore_cleanup_errors=True)


def create() -> Path:
    """Write a backup and return its path. Whoever asked for it deletes the file."""
    with _work_folder() as folder:
        database = Path(folder) / "wardrobe.db"
        _copy_database(database)
        with closing(sqlite3.connect(database)) as copy:
            kept = ",".join("?" * len(_SHARED_SETTINGS))
            copy.execute(f'DELETE FROM "{_SETTINGS}" WHERE key NOT IN ({kept})', _SHARED_SETTINGS)
            copy.commit()
            copy.execute("PRAGMA journal_mode=DELETE")
            copy.execute("VACUUM")  # what was deleted must not linger in the file
        partial = Path(folder) / "backup.zip"
        # Photos are compressed already, so squeezing them again only takes time.
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_STORED) as archive:
            about = {"app": "virtual-wardrobe", "format": FORMAT, "createdAt": datetime.now().isoformat(timespec="seconds")}
            archive.writestr("backup.json", json.dumps(about))
            archive.write(database, "wardrobe.db")
            for name in _FOLDERS:
                for file in sorted((config.STORAGE_DIR / name).iterdir()):
                    if file.is_file() and _PICTURE.fullmatch(f"storage/{name}/{file.name}"):
                        archive.write(file, f"storage/{name}/{file.name}")
        finished = BACKUPS_DIR / f"download-{datetime.now():%Y%m%d-%H%M%S-%f}.zip"
        partial.replace(finished)
    return finished


def _check(archive: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    """The pictures in a backup. Raises when the file is something else."""
    try:
        about = json.loads(archive.read("backup.json"))
        right = about["app"] == "virtual-wardrobe" and "wardrobe.db" in archive.namelist()
    except (KeyError, ValueError, TypeError):
        right = False
    if not right:
        raise BackupError(t(NOT_A_BACKUP))
    if about.get("format", 0) > FORMAT:
        raise BackupError(t("That backup is from a newer version of the app. Update this one first."))
    entries = [e for e in archive.infolist() if e.filename not in ("backup.json", "wardrobe.db") and not e.is_dir()]
    if not all(_PICTURE.fullmatch(e.filename) for e in entries):
        raise BackupError(t("That backup has files in it that aren't from Hemline."))
    if sum(e.file_size for e in archive.infolist()) + 200_000_000 > shutil.disk_usage(config.DATA_DIR).free:
        raise BackupError(t(NO_ROOM))
    return entries


def _open_database(path: Path) -> None:
    """Make sure a restored database is sound, and give an older one the columns it lacks."""
    old = create_engine(f"sqlite:///{path.as_posix()}")
    try:
        with old.connect() as connection:
            if connection.exec_driver_sql("PRAGMA integrity_check").scalar() != "ok":
                raise BackupError(t("That backup is damaged."))
        bring_up_to_date(old)
    except BackupError:
        raise
    except Exception as exc:
        raise BackupError(t("The clothes in that backup can't be read.")) from exc
    finally:
        old.dispose()


def _upload_path(upload: str) -> Path:
    if not _UPLOAD.fullmatch(upload):
        raise BackupError(t("Choose the backup again."))
    return BACKUPS_DIR / f"upload-{upload}.zip"


def receive(upload: str | None, start: int, data: bytes) -> str:
    """Add the next part of a backup that is being sent in, and return its name.

    A backup can be gigabytes, which is more than a web server should hold in memory at once.
    """
    if upload is None:
        if not data.startswith(b"PK"):  # every zip does
            raise BackupError(t(NOT_A_BACKUP))
        BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
        for old in BACKUPS_DIR.glob("upload-*.zip"):
            old.unlink(missing_ok=True)
        upload = secrets.token_hex(16)
        _upload_path(upload).touch()
    path = _upload_path(upload)
    if not path.exists() or path.stat().st_size != start:
        raise BackupError(t("The backup didn't finish uploading. Choose it again."))
    if len(data) + 200_000_000 > shutil.disk_usage(BACKUPS_DIR).free:
        path.unlink()
        raise BackupError(t(NO_ROOM))
    with path.open("ab") as file:
        file.write(data)
    return upload


def restore_upload(upload: str) -> None:
    path = _upload_path(upload)
    if not path.exists():
        raise BackupError(t("Choose the backup again."))
    try:
        restore(path)
    finally:
        path.unlink(missing_ok=True)


def restore(file: Path) -> None:
    """Replace every wardrobe with the ones in a backup. A copy of the current database is kept."""
    with _work_folder() as folder:
        database = Path(folder) / "wardrobe.db"
        try:
            with zipfile.ZipFile(file) as archive:
                pictures = _check(archive)
                with archive.open("wardrobe.db") as source, database.open("wb") as target:
                    shutil.copyfileobj(source, target)
                _open_database(database)
                # Picture names are never reused, so nothing that is here now gets overwritten.
                for entry in pictures:
                    path = config.STORAGE_DIR / entry.filename.removeprefix("storage/")
                    if not path.exists():
                        with archive.open(entry) as source, path.open("wb") as target:
                            shutil.copyfileobj(source, target)
        except zipfile.BadZipFile as exc:
            raise BackupError(t(NOT_A_BACKUP)) from exc
        _copy_database(BACKUPS_DIR / f"before-restore-{datetime.now():%Y%m%d-%H%M%S}.db")
        _replace_tables(database)


def _replace_tables(database: Path) -> None:
    """All of it or none of it: one transaction swaps the contents of every table."""
    engine.dispose()
    with closing(sqlite3.connect(config.DB_PATH, timeout=20, isolation_level=None)) as live:
        live.execute("ATTACH DATABASE ? AS saved", (str(database),))
        live.execute("BEGIN IMMEDIATE")
        try:
            for table in Base.metadata.sorted_tables:
                columns = ",".join(f'"{c.name}"' for c in table.columns)
                if table.name != _SETTINGS:
                    live.execute(f'DELETE FROM main."{table.name}"')
                live.execute(f'INSERT OR REPLACE INTO main."{table.name}" ({columns}) SELECT {columns} FROM saved."{table.name}"')
            live.execute("COMMIT")
        except sqlite3.Error as exc:
            live.execute("ROLLBACK")
            raise BackupError(t("The backup couldn't be restored. Nothing has changed.")) from exc
        finally:
            live.execute("DETACH DATABASE saved")


def tidy_up() -> None:
    """Remove downloads and uploads that were cut off when the app closed."""
    if BACKUPS_DIR.exists():
        for path in [p for name in ("download-*.zip", "upload-*.zip", "working-*") for p in BACKUPS_DIR.glob(name)]:
            if path.is_dir():
                shutil.rmtree(path, ignore_errors=True)
            else:
                path.unlink(missing_ok=True)
