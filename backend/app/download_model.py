"""Fetch the background removal model ahead of time: `python -m app.download_model`."""
from __future__ import annotations

import truststore

truststore.inject_into_ssl()

from . import config, imaging  # noqa: E402

if __name__ == "__main__":
    config.ensure_directories()
    imaging.warm_up()
    print("Ready")
