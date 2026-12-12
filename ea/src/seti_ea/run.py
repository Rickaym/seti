"""Serves the EA, and restarts its server in this process when Seti sends it another provider."""

import asyncio
import contextlib
import functools
import socket
from collections.abc import Awaitable, Callable
from typing import Protocol

import uvicorn
from fastapi import FastAPI
from loguru import logger

from seti_ea.config import Settings
from seti_ea.provider import SocketState, Supervisor
from seti_ea.provider_socket import SocketServer, SocketSetupError, socket_server
from seti_ea.redact import secrets_of
from seti_ea.server import create_app
from seti_ea.seti import SetiClient, SetiError

SYNC_PATH = "/ea/provider/sync"
SYNC_TRIES = 24
SYNC_WAIT_SECS = 5.0
SYNC_TIMEOUT_SECS = 60.0
GRACEFUL_SECS = 5


class AppFactory(Protocol):
    def __call__(
        self, settings: Settings, /, *, ready: asyncio.Event, socket_state: SocketState
    ) -> FastAPI: ...


Sync = Callable[[Settings, asyncio.Event], Awaitable[None]]


class _Server(uvicorn.Server):
    """Uvicorn's server, saying when it listens, so the EA asks for its provider only then."""

    def __init__(self, config: uvicorn.Config) -> None:
        super().__init__(config)
        self.listening = asyncio.Event()

    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        await super().startup(sockets)
        self.listening.set()


def _report(answer: object) -> None:
    if isinstance(answer, dict) and answer.get("state") == "refused":
        logger.warning(f"Seti could not hand the EA its saved provider: {answer.get('detail')}")


async def ask_for_provider(settings: Settings, listening: asyncio.Event) -> None:
    """Once the server listens, asks Seti to send any saved provider; retries while Seti starts."""
    await listening.wait()
    seti = SetiClient(settings.seti_api, token=settings.seti_api_token)
    try:
        for attempt in range(SYNC_TRIES):
            try:
                _report(await seti.post(SYNC_PATH, timeout_secs=SYNC_TIMEOUT_SECS))
                return
            except SetiError as e:
                if e.status is not None:
                    logger.warning(f"Seti refused the EA's ask for its provider: {e}")
                    return
                if attempt + 1 < SYNC_TRIES:
                    await asyncio.sleep(SYNC_WAIT_SECS)
        logger.warning("Seti did not answer; the EA runs on its host file until Seti sends a provider")
    finally:
        await seti.close()


async def _start(
    sync: Sync, server: _Server, supervisor: Supervisor, ready: asyncio.Event, first: bool
) -> None:
    """Asks for the provider; at the first start, stops the EA if the host file it keeps cannot run."""
    await sync(supervisor.settings, server.listening)
    if supervisor.pending is not None:
        return
    if first and supervisor.provider is None:
        problem = await supervisor.host_problem()
        if problem is not None:
            logger.error(f"EA cannot start: {problem}")
            supervisor.failed = True
            server.should_exit = True
            return
    ready.set()


def _socket(base: Settings, supervisor: Supervisor, state: SocketState) -> SocketServer | None:
    """The provider socket's server, or None, with the reason in `state`, when it cannot be set up."""
    if base.provider_socket is None:
        return None
    state.path = str(base.provider_socket)
    try:
        return socket_server(supervisor, base.seti_api_token, base.provider_socket)
    except SocketSetupError as e:
        state.problem = str(e)
        logger.error(f"EA runs without its provider socket: {e}")
        return None


async def _serve_socket(server: SocketServer, state: SocketState) -> None:
    await server.serve()
    if server.problem is not None:
        state.problem = server.problem


async def serve(
    base: Settings,
    secrets: list[str],
    *,
    app_factory: AppFactory = create_app,
    sync: Sync = ask_for_provider,
    supervisor: Supervisor | None = None,
) -> int:
    """Serves until stopped and returns the exit code; a provider from Seti restarts the server.

    Seti sends the provider on the EA's unix socket, which stays up across restarts. `secrets` is
    the list the log sink scrubs, extended with each provider's key.
    """
    supervisor = supervisor or Supervisor(base)
    state = SocketState()
    provider_server = _socket(base, supervisor, state)
    on_socket = (
        None if provider_server is None else asyncio.create_task(_serve_socket(provider_server, state))
    )
    starting: asyncio.Task[None] | None = None
    first = True
    try:
        while True:
            settings = supervisor.settings
            secrets[:] = sorted(set(secrets) | set(secrets_of(settings)), key=len, reverse=True)
            ready = asyncio.Event()
            config = uvicorn.Config(
                app_factory(settings, ready=ready, socket_state=state),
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
            starting = asyncio.create_task(_start(sync, server, supervisor, ready, first))
            first = False
            await server.serve()
            starting.cancel()
            if supervisor.failed:
                return 1
            if not supervisor.take():
                return 0
    finally:
        if provider_server is not None and on_socket is not None:
            provider_server.should_exit = True
            with contextlib.suppress(asyncio.CancelledError):
                await on_socket
