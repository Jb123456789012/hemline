"""One shared password for the whole app. Anyone who enters it can use every wardrobe in it."""
from __future__ import annotations

import hashlib
import hmac
import os
import sys
import threading
import time

from .language import t
from . import settings_store
from .db import init_db, session_scope
from .models import AppSetting

SESSION_COOKIE = "wardrobe_session"
PERSON_COOKIE = "wardrobe_person"
COOKIE_AGE = 365 * 24 * 3600
MAX_TRIES, TRY_WINDOW = 10, 300  # wrong passwords allowed in five minutes

_KEY = "password"  # not one of the app's settings, so it is never sent to a browser
_UNREAD = object()
_lock = threading.Lock()
_saved: object = _UNREAD
_wrong: list[float] = []


class TooManyTries(RuntimeError):
    pass


def _hash(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def _stored() -> str | None:
    """`salt:hash`, remembered because every picture request asks for it."""
    global _saved
    with _lock:
        if _saved is _UNREAD:
            with session_scope() as session:
                row = session.get(AppSetting, _KEY)
                _saved = row.value if row else None
        return _saved  # type: ignore[return-value]


def forget() -> None:
    """Read the password from the database again."""
    global _saved
    with _lock:
        _saved = _UNREAD
        _wrong.clear()


def has_password() -> bool:
    return _stored() is not None


def set_password(password: str | None) -> None:
    """None removes it. A new password signs out every other device."""
    with session_scope() as session:
        if password is None:
            session.query(AppSetting).filter(AppSetting.key == _KEY).delete()
        else:
            salt = os.urandom(16)
            session.merge(AppSetting(key=_KEY, value=f"{salt.hex()}:{_hash(password, salt)}", encrypted=False))
    forget()


def check(password: str) -> bool:
    stored = _stored()
    if stored is None:
        return True
    now = time.monotonic()
    with _lock:
        _wrong[:] = [t for t in _wrong if now - t < TRY_WINDOW]
        if len(_wrong) >= MAX_TRIES:
            raise TooManyTries(t("Too many wrong passwords. Wait five minutes, then try again."))
    salt, expected = stored.split(":")
    if hmac.compare_digest(_hash(password, bytes.fromhex(salt)), expected):
        return True
    with _lock:
        _wrong.append(now)
    return False


def token() -> str:
    """What a signed-in device holds. It stops working when the password changes."""
    return hmac.new(settings_store.secret_key(), f"session:{_stored()}".encode(), hashlib.sha256).hexdigest()


def is_signed_in(cookie: str | None) -> bool:
    return not has_password() or (cookie is not None and hmac.compare_digest(cookie.encode(), token().encode()))


if __name__ == "__main__":  # used by reset-password.bat
    init_db()
    set_password(None)
    print("The password has been removed. Restart the app, then set a new one under You > People and password.")
    sys.exit(0)
