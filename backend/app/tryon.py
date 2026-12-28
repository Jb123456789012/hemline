"""Virtual try-on jobs: the instant collage, or a render by ComfyUI or Cloudflare."""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from PIL import Image

from .language import again, t, together
from .words import garment
from . import config, dress, gpu, imaging
from .ai import lmstudio
from .cloudflare import Cloudflare, editor as cloudflare_editor
from .comfy_process import ComfyProcess
from .comfyui_client import GARMENT, ComfyClient, ComfyError, Workflow, fill, new_seed, tokens_in
from .db import session_scope
from .models import ClothingItem, Outfit
from .pajamas import worn_as
from .settings_store import Settings
from .wardrobe import is_one_piece

log = logging.getLogger(__name__)

PERSON_SIZE = (768, 1024)
# Inner layers first, so a jacket is drawn over the shirt.
WEAR_ORDER = {"bottom": 0, "top": 1, "outerwear": 2}
WORN_ON = {"top": "upper body", "bottom": "legs", "outerwear": "over the top", "shoes": "feet"}


@dataclass
class Garment:
    category: str
    cutout: Path
    description: str
    cloth_type: str  # upper, lower or overall
    name: str = ""
    warmth: int = 3


@dataclass
class TryOnJob:
    id: str
    outfit_id: int
    mode: str
    status: str = "running"  # running, done, failed or cancelled
    progress: float = 0
    message: str = field(default_factory=lambda: t("Getting ready"))
    render_url: str | None = None
    note: str | None = None
    finished_at: float | None = None
    task: asyncio.Task[None] | None = None

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "outfitId": self.outfit_id,
            "mode": self.mode,
            "status": self.status,
            "progress": round(min(1.0, max(0.0, self.progress)), 3),
            "message": again(self.message),
            "renderUrl": self.render_url,
            "note": again(self.note),
        }


def describe(item: ClothingItem) -> Garment:
    # Only the main color: "burgundy and white" makes the model color-block a tee with a white print.
    if is_one_piece(item):
        cloth_type = "overall"
    else:
        cloth_type = "lower" if worn_as(item) == "bottom" else "upper"
    return Garment(
        category=worn_as(item),
        # A flattened picture that was drawn by AI isn't what the item really looks like.
        cutout=config.STORAGE_DIR / (item.cutout_path if item.flat_is_drawing else item.picture_path),
        description=f"{item.primary_color} {item.sub_category or item.category}".strip(),
        cloth_type=cloth_type,
        # A color name keeps black jeans from turning blue, but makes the model paint over patterns.
        name=(f"{item.primary_color} " if not item.secondary_colors else "") + (item.sub_category or item.category),
        warmth=item.warmth_score,
    )


def uses_built_in(mode: str, name: str) -> bool:
    return mode == "custom_workflow" and (
        name in ("", config.BUILT_IN_WORKFLOW) or not config.CUSTOM_WORKFLOW_PATH.exists()
    )


def load_workflow(mode: str, name: str) -> Workflow:
    if mode == "custom_workflow":
        path = config.CUSTOM_WORKFLOW_PATH
        # The built-in one is read from the app itself, so an update improves it for everyone.
        if uses_built_in(mode, name):
            path = config.WORKFLOWS_DIR / "dress_api.json"
    else:
        path = config.WORKFLOWS_DIR / f"{mode}_api.json"
    return json.loads(path.read_text(encoding="utf-8"))


class TryOnManager:
    def __init__(self, client: httpx.AsyncClient, process: ComfyProcess) -> None:
        self._client = client
        self._process = process
        self._jobs: dict[str, TryOnJob] = {}

    def get(self, job_id: str) -> TryOnJob | None:
        return self._jobs.get(job_id)

    def running(self) -> list[TryOnJob]:
        return [job for job in self._jobs.values() if job.status == "running"]

    def start(
        self, settings: Settings, outfit_id: int, garments: list[Garment], avatar: Path | None
    ) -> TryOnJob:
        running = next((j for j in self._jobs.values() if j.outfit_id == outfit_id and j.status == "running"), None)
        if running:
            return running
        now = time.monotonic()
        self._jobs = {k: j for k, j in self._jobs.items() if not j.finished_at or now - j.finished_at < 3600}
        job = TryOnJob(id=uuid.uuid4().hex, outfit_id=outfit_id, mode=settings.vtonMode)
        self._jobs[job.id] = job
        job.task = asyncio.create_task(self._run(job, settings, garments, avatar))
        return job

    def cancel(self, job: TryOnJob) -> None:
        if job.status == "running" and job.task:
            job.task.cancel()

    async def shutdown(self) -> None:
        tasks = [j.task for j in self._jobs.values() if j.task and not j.task.done()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _run(self, job: TryOnJob, settings: Settings, garments: list[Garment], avatar: Path | None) -> None:
        try:
            if job.mode == "mock":
                pieces = [(g.category, g.cutout) for g in garments]
                image = await asyncio.to_thread(imaging.flat_lay, pieces, avatar)
            else:
                if avatar is None:
                    raise ComfyError(t("Add a full-body reference photo in Settings first."))
                image = await self._render(job, settings, garments, avatar)
            await asyncio.to_thread(self._store, job, image)
            job.progress, job.status, job.message = 1, "done", t("Ready")
        except asyncio.CancelledError:
            job.status, job.message = "cancelled", t("Stopped")
        except (ComfyError, gpu.GpuBusyError) as exc:
            job.status, job.message = "failed", str(exc)
        except Exception:
            log.exception("Try-on job failed")
            job.status, job.message = "failed", t("The preview couldn't be made. The server window has the details.")
        finally:
            job.finished_at = time.monotonic()

    def _store(self, job: TryOnJob, image: Image.Image) -> None:
        name = f"outfit-{job.outfit_id}-{uuid.uuid4().hex[:8]}.jpg"
        imaging.save_jpeg(image, config.RENDERS_DIR / name, quality=92)
        with session_scope() as session:
            outfit = session.get(Outfit, job.outfit_id)
            previous = outfit.try_on_render_path if outfit else None
            if outfit:
                outfit.try_on_render_path = f"tryon_renders/{name}"
        if previous:
            (config.STORAGE_DIR / previous).unlink(missing_ok=True)
        job.render_url = f"/storage/tryon_renders/{name}"

    async def _render(
        self, job: TryOnJob, settings: Settings, garments: list[Garment], avatar: Path
    ) -> Image.Image:
        if job.mode == "cloudflare":
            return await self._dress_at_cloudflare(job, settings, garments, avatar)
        workflow = load_workflow(job.mode, settings.customWorkflowName)
        job.message = t("Connecting to ComfyUI")

        def report(message: str) -> None:
            job.message = message

        comfy = await self._process.ensure(settings, report)
        missing = await comfy.missing_nodes(workflow)
        if missing:
            raise ComfyError(
                t("ComfyUI is missing nodes this workflow needs: {missing}. For the built-in one, press Set up ComfyUI in Settings. The README covers the others.", missing=', '.join(missing))
            )

        if uses_built_in(job.mode, settings.customWorkflowName):
            return await self._dress(job, comfy, settings, garments, avatar)

        per_garment = GARMENT in tokens_in(workflow)
        if per_garment:
            passes = [[g] for g in sorted(garments, key=lambda g: WEAR_ORDER.get(g.category, 9)) if g.category in WEAR_ORDER]
            left_out = [garment(g.description) for g in garments if g.category not in WEAR_ORDER]
            if left_out:
                job.note = t("This try-on model only handles clothes, so it leaves out: {items}.", items=', '.join(left_out))
        else:
            passes = [garments]
            if any(g.category == "shoes" for g in garments):
                job.note = t("Shoes often keep their original look in this preview.")
        if not passes:
            raise ComfyError(t("This outfit has nothing the try-on model can render."))

        job.message = t("Waiting for the graphics card")
        async with gpu.exclusive(wait_seconds=600):
            await lmstudio.unload_all(self._client, settings.lmStudioUrl)
            gpu.comfy_models_loaded = True
            with Image.open(avatar) as photo:
                photo_size = photo.size
                person = await asyncio.to_thread(imaging.pad_to, photo, PERSON_SIZE)
            for index, group in enumerate(passes):
                person = await self._pass(job, comfy, workflow, person, group, index, len(passes))
        return imaging.unpad(person, photo_size, PERSON_SIZE)

    async def _dress(
        self, job: TryOnJob, comfy: ComfyClient, settings: Settings, garments: list[Garment], avatar: Path
    ) -> Image.Image:
        job.message = t("Waiting for the graphics card")
        async with gpu.exclusive(wait_seconds=600):
            await lmstudio.unload_all(self._client, settings.lmStudioUrl)
            gpu.comfy_models_loaded = True
            return await self._put_on(job, garments, avatar, lambda progress: dress.editor(comfy, job.id[:12], progress))

    async def _dress_at_cloudflare(
        self, job: TryOnJob, settings: Settings, garments: list[Garment], avatar: Path
    ) -> Image.Image:
        if not settings.cloudflareTokens:
            raise ComfyError(t("Cloudflare isn't connected. Connect it under You > Try-on and smoothing."))
        cloudflare = Cloudflare(self._client, settings.cloudflareAccount, settings.cloudflareTokens[0])
        return await self._put_on(job, garments, avatar, lambda progress: cloudflare_editor(cloudflare, progress))

    async def _put_on(
        self, job: TryOnJob, garments: list[Garment], avatar: Path,
        editor: Callable[[Callable[[float], None]], dress.Edit],
    ) -> Image.Image:
        pieces = [
            dress.Piece(g.category, g.name or g.description, g.cutout, g.cloth_type == "overall", g.warmth) for g in garments
        ]
        steps, hidden = dress.plan(pieces)  # `hidden` says what can't be seen
        total, step, doing = len(steps), 0, job.message

        def begin(number: int, message: str) -> None:
            nonlocal step, doing
            step, doing, job.progress = number, message, number / total
            job.message = doing

        def progress(fraction: float) -> None:
            job.progress = max(job.progress, (step + max(0.0, fraction)) / total)  # shoes take two edits
            job.message = doing  # ComfyUI may have had to start again

        with Image.open(avatar) as photo:
            picture = photo.convert("RGB")
        result, note = await dress.dress(picture, steps, editor(progress), begin)
        job.note = together(hidden, note)
        return result

    async def _pass(
        self,
        job: TryOnJob,
        comfy: ComfyClient,
        workflow: Workflow,
        person: Image.Image,
        group: list[Garment],
        index: int,
        total: int,
    ) -> Image.Image:
        sheet = await asyncio.to_thread(imaging.garment_sheet, [(g.category, g.cutout) for g in group])
        if len(group) == 1:
            sheet = imaging.pad_to(sheet, PERSON_SIZE)
        prefix = f"{job.id[:12]}-{index}"
        person_name = await comfy.upload(await asyncio.to_thread(imaging.png_bytes, person), f"{prefix}-person.png")
        garment_name = await comfy.upload(await asyncio.to_thread(imaging.png_bytes, sheet), f"{prefix}-garment.png")
        description = ", ".join(
            f"{g.description} ({WORN_ON[g.category]})" if len(group) > 1 and g.category in WORN_ON else g.description
            for g in group
        )
        filled = fill(
            workflow,
            {
                "person_image": person_name,
                "garment_image": garment_name,
                "outfit_image": garment_name,
                "cloth_type": group[0].cloth_type,
                "garment_description": description,
                "outfit_description": description,
                "seed": new_seed(),
            },
        )

        def report(fraction: float, message: str) -> None:
            job.progress = (index + max(0.0, fraction)) / total
            job.message = message if total == 1 else together(message, t("({n} of {total} garments)", n=index + 1, total=total)) or ""

        return await asyncio.to_thread(imaging.decode_image, await comfy.run(filled, report))
