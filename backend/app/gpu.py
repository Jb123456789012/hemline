"""One heavy GPU job at a time: a 16 GB card can't hold a local LLM and a try-on model.

Work that someone is waiting for goes first. Background work is stopped for it, and starts again
once the card has been quiet for a while.
"""
from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

QUIET_SECONDS = 45  # long enough to stay out of the way between two scans

_lock = asyncio.Lock()
_wanted = 0  # jobs that someone is waiting for, running or about to
_last_wanted = float("-inf")
_background: asyncio.Task[None] | None = None

# True once this app has rendered in ComfyUI and its models may still sit in VRAM.
comfy_models_loaded = False


class GpuBusyError(RuntimeError):
    pass


def in_use() -> bool:
    """Someone is waiting for the card, or was a moment ago."""
    return _wanted > 0 or time.monotonic() - _last_wanted < QUIET_SECONDS


@asynccontextmanager
async def exclusive(wait_seconds: float) -> AsyncIterator[None]:
    """The card for a job that someone is waiting for."""
    global _wanted, _last_wanted
    _wanted += 1
    try:
        if _background is not None:
            _background.cancel()
        try:
            await asyncio.wait_for(_lock.acquire(), wait_seconds)
        except TimeoutError as exc:
            raise GpuBusyError("The graphics card is busy with another job.") from exc
        try:
            yield
        finally:
            _lock.release()
    finally:
        _wanted -= 1
        _last_wanted = time.monotonic()


@asynccontextmanager
async def background() -> AsyncIterator[None]:
    """The card while nobody else needs it. The calling task is cancelled when somebody does."""
    global _background
    while True:
        while in_use():
            await asyncio.sleep(0.5)
        await _lock.acquire()
        if not in_use():
            break
        _lock.release()
    _background = asyncio.current_task()
    try:
        yield
    finally:
        _background = None
        _lock.release()
