"""FastAPI application: `python -m uvicorn app.main:app --host 0.0.0.0 --port 8765`."""
from __future__ import annotations

import asyncio

# Use the certificates that Windows or the Mac trusts. Antivirus and work networks often re-sign HTTPS
# traffic, and Python's bundled certificates reject that.
import truststore

truststore.inject_into_ssl()

import logging  # noqa: E402
import threading  # noqa: E402
from collections.abc import AsyncIterator, Awaitable, Callable  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402
from urllib.parse import urlsplit  # noqa: E402

import httpx  # noqa: E402
from fastapi import FastAPI, Request, Response  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

from . import language
from .language import t
from . import access, backs, backup, config, drafts, settings_store, shown  # noqa: E402
from .ai.router import AiRouter  # noqa: E402
from .db import init_db  # noqa: E402
from .comfy_process import ComfyProcess  # noqa: E402
from .comfy_setup import ComfySetup  # noqa: E402
from .flatten import FlattenQueue  # noqa: E402
from .routes import advice, device, people, planner, settings, stylist, wardrobe  # noqa: E402
from .tryon import TryOnManager  # noqa: E402
from .updates import Updates  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)

config.ensure_directories()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    init_db()
    access.forget()
    settings_store.seed_from_env()
    drafts.remove_expired()
    backup.tidy_up()
    await asyncio.to_thread(shown.prepare_all)
    async with httpx.AsyncClient(follow_redirects=False) as client:
        app.state.http = client
        app.state.ai = AiRouter(client)
        comfy = app.state.comfy = ComfyProcess(client)
        app.state.comfy_setup = ComfySetup(client, comfy)
        app.state.tryon = TryOnManager(client, comfy)
        app.state.updates = Updates(client)
        app.state.updates.tidy_up()
        flatten = app.state.flatten = FlattenQueue(client, comfy)
        app.state.comfy_setup.on_ready = flatten.add_waiting
        unfinished = asyncio.create_task(flatten.add_waiting())  # from before the app was closed
        threading.Thread(target=backs.cut_waiting, name="backs of clothes", daemon=True).start()
        yield
        unfinished.cancel()
        await app.state.updates.stop()
        await app.state.tryon.shutdown()
        await flatten.stop()
        await app.state.comfy_setup.stop()
        await asyncio.to_thread(comfy.stop)


app = FastAPI(title="Hemline", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def ask_for_password(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """Everything needs the shared password once one is set, including the pictures."""
    if request.url.path not in ("/api/health", "/api/session"):
        if not access.is_signed_in(request.cookies.get(access.SESSION_COOKIE)):
            return JSONResponse({"detail": t("Enter the password to continue.")}, status_code=401)
    return await call_next(request)


@app.middleware("http")
async def block_other_sites(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """Stop other websites open in the same browser from changing this app's data."""
    origin = request.headers.get("origin")
    if origin and request.method not in ("GET", "HEAD", "OPTIONS"):
        allowed = {request.headers.get("host"), request.headers.get("x-forwarded-host")}
        if urlsplit(origin).netloc not in allowed:
            return JSONResponse({"detail": t("Requests from other websites are blocked.")}, status_code=403)
    return await call_next(request)


@app.middleware("http")
async def speak_their_language(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """The last one added is the first to run, so the messages above are translated too."""
    language.use(request.headers.get(language.HEADER))
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def readable_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0]
    message = str(first.get("msg", t("Invalid value"))).removeprefix("Value error, ")
    field = first.get("loc", ("",))[-1]
    return JSONResponse({"detail": message if first.get("type") == "value_error" else f"{field}: {message}"}, 422)


@app.get("/api/health")
def health() -> dict[str, str]:
    return config.HEALTHY


app.include_router(people.router)
app.include_router(settings.router)
app.include_router(wardrobe.router)
app.include_router(stylist.router)
app.include_router(planner.router)
app.include_router(advice.router)
app.include_router(device.router)
app.mount("/storage", StaticFiles(directory=config.STORAGE_DIR), name="storage")
