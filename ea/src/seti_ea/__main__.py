"""Entry point: `uv run --project ea python -m seti_ea`."""

import asyncio
import sys

from loguru import logger

from seti_ea import aioice_close, aiortc_jitter, aiortc_opus
from seti_ea.config import load_settings
from seti_ea.redact import scrubbing_sink, secrets_of
from seti_ea.run import serve


def main() -> None:
    settings = load_settings()
    aiortc_opus.install()
    aiortc_jitter.install()
    aioice_close.install()
    logger.remove()
    secrets = secrets_of(settings)
    logger.add(scrubbing_sink(sys.stderr, secrets), level="INFO", colorize=False)
    if settings.missing:
        missing = ", ".join(settings.missing)
        logger.info(f"EA not set up yet: it waits for {missing} in {settings.keys_hint}; see Settings, EA")
    sys.exit(asyncio.run(serve(settings, secrets)))


if __name__ == "__main__":
    main()
