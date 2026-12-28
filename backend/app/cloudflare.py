"""Realistic try-on without a strong graphics card, with FLUX.2 klein at Cloudflare Workers AI.

It is off until someone connects their own free Cloudflare account and agrees that photos of people are sent there.
On Cloudflare's free plan this can't cost anything: once the day's free amount is used up, it refuses until tomorrow.
"""
from __future__ import annotations

import asyncio
import base64
import re
from collections.abc import Callable
from typing import Any

import httpx
from PIL import Image

from .language import t
from . import imaging
from .comfyui_client import ComfyError, new_seed
from .dress import Edit

BASE = "https://api.cloudflare.com/client/v4"
MODEL = "@cf/black-forest-labs/flux-2-klein-4b"
ACCOUNT_ID = re.compile(r"[0-9a-f]{32}")
_LONGEST_INPUT = 496  # pictures sent along have to be smaller than 512 x 512
_BUSY_TRIES = 4
_USED_UP, _BUSY = 3036, 3040  # Cloudflare's own error numbers


class CloudflareError(ComfyError):
    """Any problem with Cloudflare, worded for the person using the app."""


def _codes(response: httpx.Response) -> set[int]:
    try:
        return {int(error["code"]) for error in response.json()["errors"]}
    except (ValueError, KeyError, TypeError):
        return set()


def _explain(response: httpx.Response) -> str:
    codes = _codes(response)
    if _USED_UP in codes:
        return t("You've used up today's free try-ons from Cloudflare. They reset at midnight UTC.")
    if response.status_code == 429 or _BUSY in codes:
        return t("Cloudflare is busy right now. Try again in a few minutes.")
    if response.status_code in (401, 403) or codes & {10000, 9109}:
        return t("Cloudflare didn't accept the account ID and token. Copy both again under You > Try-on and smoothing.")
    if response.status_code == 404:
        return t("Cloudflare doesn't know this account ID or no longer offers this model.")
    return t("Cloudflare couldn't make the picture (HTTP {status_code}). Try again.", status_code=response.status_code)


class Cloudflare:
    def __init__(self, client: httpx.AsyncClient, account: str, token: str) -> None:
        self._client = client
        self._url = f"{BASE}/accounts/{account}/ai"
        self._headers = {"Authorization": f"Bearer {token}"}

    async def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        try:
            return await self._client.request(method, f"{self._url}{path}", headers=self._headers, **kwargs)
        except httpx.HTTPError as exc:
            raise CloudflareError(t("Cloudflare can't be reached. Check this computer's internet connection.")) from exc

    async def check(self) -> None:
        """Raises unless the account ID and token work together. Sends no pictures and uses none of the free amount."""
        response = await self._request("GET", "/models/search", params={"search": "flux-2-klein-4b", "per_page": 1}, timeout=20)
        if response.is_error:
            raise CloudflareError(_explain(response))

    async def draw(self, picture: Image.Image, items: list[Image.Image], prompt: str) -> Image.Image:
        fields = {"prompt": prompt, "width": str(picture.width), "height": str(picture.height), "seed": str(new_seed())}
        files = {
            f"input_image_{i}": (f"{i}.png", await asyncio.to_thread(_small, image), "image/png")
            for i, image in enumerate([picture, *items])
        }
        for attempt in range(_BUSY_TRIES):
            response = await self._request("POST", f"/run/{MODEL}", data=fields, files=files, timeout=120)
            if response.status_code != 429 or _USED_UP in _codes(response) or attempt == _BUSY_TRIES - 1:
                break
            await asyncio.sleep(3 * 2**attempt)
        if response.is_error:
            raise CloudflareError(_explain(response))
        try:
            body = response.json()
            encoded = (body.get("result") or body)["image"]
            return await asyncio.to_thread(imaging.decode_image, base64.b64decode(encoded))
        except (ValueError, KeyError, TypeError, AttributeError, imaging.ImageError) as exc:
            raise CloudflareError(t("Cloudflare answered without a picture. Try again.")) from exc


def _small(picture: Image.Image) -> bytes:
    """As PNG, made from the pixels only, so nothing else that a photo file can hold is sent."""
    scale = min(1.0, _LONGEST_INPUT / max(picture.size))
    size = tuple(max(16, round(side * scale / 16) * 16) for side in picture.size)
    clean = Image.new("RGB", size)
    clean.paste(picture.convert("RGB").resize(size, Image.Resampling.LANCZOS))
    return imaging.png_bytes(clean)


def editor(cloudflare: Cloudflare, progress: Callable[[float], None]) -> Edit:
    """Runs one edit at Cloudflare."""

    async def edit(picture: Image.Image, items: list[Image.Image], prompt: str) -> Image.Image:
        progress(0.1)
        drawn = await cloudflare.draw(picture, items, prompt)
        progress(0.9)
        return drawn

    return edit
