"""Opening the app on a phone, keeping a copy of everyone's wardrobe, and passing the app on."""
from __future__ import annotations

import asyncio
import os
import subprocess
from datetime import date
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse

from ..language import again, t
from .. import backup, config, phone, share, updates
from ..schemas import ApiModel
from .common import Flatten, TryOn

router = APIRouter(prefix="/api", tags=["device"])


class AddressOut(ApiModel):
    kind: str
    url: str
    code: list[str]


@router.get("/phone")
async def phone_addresses(port: Annotated[int, Query(ge=1, le=65535)] = 3000) -> list[AddressOut]:
    found = await asyncio.to_thread(phone.addresses, port)
    return [AddressOut(kind=a.kind, url=a.url, code=a.code) for a in found]


class SecureOut(ApiModel):
    ok: bool
    message: str = ""
    link: str | None = None


@router.post("/phone/secure")
async def turn_on_secure_address(port: Annotated[int, Query(ge=1, le=65535)] = 3000) -> SecureOut:
    """One press for `tailscale serve`. Only for this app: any other program on the PC stays out of reach."""
    if not await _is_this_app(port):
        raise HTTPException(422, t("The app isn't at that address."))
    try:
        await asyncio.to_thread(phone.turn_on_secure, port)
    except phone.SecureError as exc:
        return SecureOut(ok=False, message=str(exc), link=exc.link)
    return SecureOut(ok=True)


@router.post("/phone/allow", status_code=204)
async def let_phones_in() -> None:
    """Passes the wish on to the Windows or Mac app, which restarts this one. Windows asks at the PC first."""
    program = os.environ.get("HEMLINE_SETUP")
    if not (config.PHONES_OFF and program and Path(program).is_file()):
        raise HTTPException(409, t("Phones can already open the app."))
    await asyncio.to_thread(subprocess.Popen, [program, "--phones"])


async def _is_this_app(port: int) -> bool:
    try:
        async with httpx.AsyncClient(timeout=5, trust_env=False) as http:
            answer = await http.get(f"http://127.0.0.1:{port}/api/health")
            return answer.json() == config.HEALTHY
    except (httpx.HTTPError, ValueError):
        return False


@router.get("/share")
async def download_app() -> Response:
    """The app itself, for someone with their own PC. Nobody's clothes, photos or keys are in it."""
    if setup := share.setup_file():
        return FileResponse(setup, media_type="application/octet-stream", filename="Hemline-Setup.exe")
    data = await asyncio.to_thread(share.create)
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{share.NAME}.zip"'})


class UpdateOut(ApiModel):
    installed: bool  # False when the app runs from its source, which can't update itself
    current: str
    newest: str | None = None  # only when it's newer
    changes: list[str] = []
    setup_file: str | None = None  # where to download it, when the newest version needs it
    phase: str = "none"
    progress: float = 0
    message: str = ""


@router.get("/update")
async def look_for_update(request: Request, now: bool = False) -> UpdateOut:
    if updates.program() is None:
        return UpdateOut(installed=False, current=share.version())
    looking: updates.Updates = request.app.state.updates
    state = looking.current()
    try:
        release = await looking.newest(now)
    except updates.UpdateError as exc:
        raise HTTPException(502, str(exc)) from exc
    return UpdateOut(
        installed=True, current=share.version(), newest=release.version if release else None, changes=release.changes if release else [],
        setup_file=updates.SETUP_ADDRESS if release and not release.url else None, phase=state.phase, progress=state.progress, message=again(state.message),
    )


@router.post("/update", status_code=202)
async def update(request: Request) -> UpdateOut:
    try:
        await request.app.state.updates.start()
    except updates.UpdateError as exc:
        raise HTTPException(409, str(exc)) from exc
    return await look_for_update(request)


@router.post("/remove", status_code=204)
async def ask_to_remove() -> None:
    """Opens the window that removes Hemline, on the computer itself. Nothing is gone until someone there says so."""
    program = updates.program()
    if program is None or updates.remover() != "window":
        raise HTTPException(409, t("This copy of Hemline can't remove itself."))
    await asyncio.to_thread(subprocess.Popen, [str(program), "--remove"])


@router.get("/backup")
async def download_backup(later: BackgroundTasks) -> FileResponse:
    path = await asyncio.to_thread(backup.create)
    later.add_task(path.unlink, missing_ok=True)
    return FileResponse(path, media_type="application/zip", filename=f"wardrobe-backup-{date.today().isoformat()}.zip")


class Upload(ApiModel):
    upload: str


@router.post("/restore/parts")
async def receive_backup_part(request: Request, start: Annotated[int, Query(ge=0)] = 0, upload: str | None = None) -> Upload:
    """A backup arrives in parts, in order. The first one gets the name the others are sent with."""
    data = bytearray()
    async for block in request.stream():
        data += block
        if len(data) > config.MAX_UPLOAD_BYTES:
            raise HTTPException(413, t("Send the backup in smaller parts."))
    try:
        return Upload(upload=await asyncio.to_thread(backup.receive, upload, start, bytes(data)))
    except backup.BackupError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/restore", status_code=204)
async def restore_backup(body: Upload, flatten: Flatten, tryon: TryOn) -> None:
    # Nothing may be writing to a closet that is about to be replaced.
    await flatten.stop()
    await tryon.shutdown()
    try:
        await asyncio.to_thread(backup.restore_upload, body.upload)
    except backup.BackupError as exc:
        raise HTTPException(422, str(exc)) from exc
