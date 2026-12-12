"""Serves the EA, and restarts its server in this process when Seti sends it another provider."""

import asyncio
import functools
import socket
from collections.abc import Awaitable, Callable
from typing import Protocol

import uvicorn
from fastapi import FastAPI
from loguru import logger

from seti_ea.config import Settings
from seti_ea.provider import Supervisor
from seti_ea.redact import secrets_of
from seti_ea.server import create_app
from seti_ea.seti import SetiClient, SetiError

SYNC_PATH = "/ea/provider/sync"
SYNC_TRIES = 24
SYNC_WAIT_SECS = 5.0
SYNC_TIMEOUT_SECS = 60.0
GRACEFUL_SECS = 5


class AppFactory(Protocol):
    def __call__(self, settings: Settings, /, *, supervisor: Supervisor, ready: asyncio.Event) -> FastAPI: ...


Sync = Callable[[Settings, asyncio.Event], Awaitable[None]]


class _Server(uvicorn.Server):
    """Uvicorn's server, saying when it listens, since Seti sends the provider to its port."""

    def __init__(self, config: uvicorn.Config) -> None:
        super().__init__(config)
        self.listening = asyncio.Event()

    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        await super().startup(sockets)
        self.listening.set()


async def ask_for_provider(settings: Settings, listening: asyncio.Event) -> None:
    """Once the server listens, asks Seti to send any saved provider; retries while Seti starts."""
    await listening.wait()
    seti = SetiClient(settings.seti_api, token=settings.seti_api_token)
    try:
        for attempt in range(SYNC_TRIES):
            try:
                await seti.post(SYNC_PATH, timeout_secs=SYNC_TIMEOUT_SECS)
                return
            except SetiError as e:
                if e.status is not None:
                    logger.warning(f"Seti did not send the EA a provider: {e}")
                    return
                if attempt + 1 < SYNC_TRIES:
                    await asyncio.sleep(SYNC_WAIT_SECS)
        logger.warning("Seti did not answer; the EA runs on its host file until Seti sends a provider")
    finally:
        await seti.close()


async def _sync_then_ready(sync: Sync, server: _Server, supervisor: Supervisor, ready: asyncio.Event) -> None:
    await sync(supervisor.settings, server.listening)
    if supervisor.pending is None:
        ready.set()


async def serve(
    base: Settings,
    secrets: list[str],
    *,
    app_factory: AppFactory = create_app,
    sync: Sync = ask_for_provider,
) -> None:
    """Serves until stopped; a provider from Seti restarts the server on it, ending any live call.

    `secrets` is the list the log sink scrubs, extended with each provider's key.
    """
    supervisor = Supervisor(base)
    syncing: asyncio.Task[None] | None = None
    while True:
        settings = supervisor.settings
        secrets[:] = sorted(set(secrets) | set(secrets_of(settings)), key=len, reverse=True)
        ready = asyncio.Event()
        config = uvicorn.Config(
            app_factory(settings, supervisor=supervisor, ready=ready),
            host="127.0.0.1",
            port=settings.port,
            log_level="warning",
            timeout_graceful_shutdown=GRACEFUL_SECS,
        )
        server = _Server(config)
        supervisor.serving(functools.partial(setattr, server, "should_exit", True))
        logger.info(
            f"EA listening on 127.0.0.1:{settings.port} with model {settings.model} "
            f"on {settings.llm_api} at {settings.llm_host}, provider from {settings.provider_source}"
        )
        if syncing is None:
            syncing = asyncio.create_task(_sync_then_ready(sync, server, supervisor, ready))
        else:
            ready.set()
        await server.serve()
        if not supervisor.take():
            syncing.cancel()
            return
