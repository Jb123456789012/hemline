"""The addresses other devices can open the app at, each with a QR code to point a camera at."""
from __future__ import annotations

import ipaddress
import json
import os
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import psutil

from .language import t
from . import config

_TAILSCALE_RANGE = ipaddress.ip_network("100.64.0.0/10")
_VIRTUAL = re.compile("vethernet|virtualbox|vmware|docker|wsl|hyper-v|^bridge|^vmenet", re.I)
_HTTPS_PORTS = (443, 8443, 10000, 10443)
_MADE_HERE = config.DATA_DIR / "tailscale.txt"  # the port of the secure address, if this app turned it on
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


@dataclass(frozen=True)
class Address:
    kind: str  # "secure" and "tailscale" work from anywhere, "wifi" only at home
    url: str
    code: list[str]  # rows of the QR code, "1" for a dark square


def qr_rows(text: str) -> list[str]:
    grid = cv2.QRCodeEncoder.create().encode(text)
    dark = grid == 0
    rows = [i for i, row in enumerate(dark) if row.any()]
    columns = [i for i, column in enumerate(dark.T) if column.any()]
    inner = dark[rows[0] : rows[-1] + 1, columns[0] : columns[-1] + 1]  # the page draws its own margin
    return ["".join("1" if on else "0" for on in row) for row in inner]


class SecureError(Exception):
    """Says why there's no secure address. `link` is a page that puts it right, if there is one."""

    def __init__(self, message: str, link: str | None = None) -> None:
        super().__init__(message)
        self.link = link


_TAILSCALE_PLACES = (
    ("/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale")
    if config.MAC
    else (r"C:\Program Files\Tailscale\tailscale.exe",)
)


def _tailscale_program() -> str | None:
    # On a Mac the app itself is also the command, once TAILSCALE_BE_CLI says so.
    found = shutil.which("tailscale")
    return next((place for place in ((found,) if found else _TAILSCALE_PLACES) if Path(place).exists()), None)


def _tailscale(*arguments: str, timeout: float = 4) -> str:
    program = _tailscale_program()
    if program is None:
        raise SecureError(t("Tailscale isn't installed on this computer."))
    try:
        answer = subprocess.run([program, *arguments], capture_output=True, timeout=timeout, creationflags=_NO_WINDOW, env={**os.environ, "TAILSCALE_BE_CLI": "1"})
        said, failed = answer.stdout + b"\n" + answer.stderr, answer.returncode != 0
    except subprocess.TimeoutExpired as exc:  # it waits for the page it asks to open
        said, failed = (exc.stdout or b"") + b"\n" + (exc.stderr or b""), True
    except OSError as exc:
        raise SecureError(t("Tailscale couldn't be started.")) from exc
    text = said.decode("utf-8", "replace").strip()
    if not failed:
        return answer.stdout.decode("utf-8", "replace")
    if link := re.search(r"https://login\.tailscale\.com/\S+", text):
        raise SecureError(t("Tailscale needs you to turn on secure addresses for your account first. It's free."), link[0])
    raise SecureError(t("Tailscale said: {text}", text=text.splitlines()[-1][:200]) if text else t("Tailscale didn't answer."))


def _serve_config() -> dict[str, Any]:
    try:
        return json.loads(_tailscale("serve", "status", "--json") or "{}") or {}
    except ValueError:
        return {}


def turn_on_secure(port: int) -> None:
    """Have Tailscale pass an HTTPS address on to this app. Browsers need one for the live camera."""
    config = _serve_config()
    if _secure_urls(port, config):
        return
    taken = {str(number) for number in config.get("TCP") or {}}
    free = next((number for number in _HTTPS_PORTS if str(number) not in taken), None)
    if free is None:
        raise SecureError(t("Other apps on this computer already use all of Tailscale's usual secure addresses."))
    _tailscale("serve", "--bg", f"--https={free}", f"http://127.0.0.1:{port}", timeout=10)
    _MADE_HERE.write_text(str(free), "utf-8")
    if not _secure_urls(port, _serve_config()):
        raise SecureError(t("Tailscale is still setting up the address. Try again in a minute."))


def turn_off_secure(port: int) -> None:
    """Take back the address that turn_on_secure() made, when Hemline is removed. One that someone made by hand stays."""
    try:
        made = _MADE_HERE.read_text("utf-8").strip()
    except OSError:
        return
    for host, entry in (_serve_config().get("Web") or {}).items():
        handlers = entry.get("Handlers") or {}
        ours = list(handlers) == ["/"] and _leads_here(handlers["/"], port)
        if made.isdigit() and ours and host.endswith(f":{made}"):
            _tailscale("serve", f"--https={made}", "off", timeout=10)
    _MADE_HERE.unlink()


def _leads_here(handler: dict[str, Any], port: int) -> bool:
    return re.fullmatch(rf"https?://(127\.0\.0\.1|localhost):{port}/?", handler.get("Proxy", "")) is not None


def _secure_urls(port: int, config: dict[str, Any]) -> list[str]:
    """HTTPS addresses that Tailscale already passes on to this app, if any."""
    urls = []
    for host, entry in (config.get("Web") or {}).items():
        if _leads_here((entry.get("Handlers") or {}).get("/", {}), port):
            urls.append(f"https://{host.removesuffix(':443')}")
    return urls


def addresses(port: int) -> list[Address]:
    try:
        urls = [("secure", url) for url in _secure_urls(port, _serve_config())]
    except SecureError:
        urls = []
    if config.PHONES_OFF:  # the secure address goes through Tailscale on this PC, so it still works
        return [Address(kind, url, qr_rows(url)) for kind, url in urls]
    up = {name for name, state in psutil.net_if_stats().items() if state.isup}
    home, away = [], []
    for name, found in psutil.net_if_addrs().items():
        if name not in up or _VIRTUAL.search(name):
            continue
        for entry in found:
            try:
                address = ipaddress.IPv4Address(entry.address)
            except ValueError:
                continue
            if address.is_loopback or address.is_link_local:
                continue
            if name.startswith("utun") and address not in _TAILSCALE_RANGE:
                continue  # another VPN on a Mac
            url = f"http://{address}:{port}"
            (away if address in _TAILSCALE_RANGE else home).append(url)
    urls += [("wifi", url) for url in home] + [("tailscale", url) for url in away]
    return [Address(kind, url, qr_rows(url)) for kind, url in urls]
