"""The EA's model provider as the user set it in Seti, which wins over the host file while it is saved.

Seti sends it to `PUT /provider` on the EA's unix socket with the EA's token, when the user saves or
removes it and when the EA asks after each start. The key lives only in Seti's sealed store and this
process's memory.
"""

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any
from urllib.parse import urlsplit

from loguru import logger

from seti_ea.config import LLM_APIS, OPENAI_HOST, PROVIDER_HOST, PROVIDER_SETI, Settings
from seti_ea.llm import check_endpoint, check_provider
from seti_ea.redact import scrub, secrets_of

KINDS = ("openai", "endpoint")
EFFORTS = ("default", "none", "low", "medium", "high")
FIELD_MAX = 4096
# Lets the answer to Seti leave before the server stops for the restart.
RESTART_DELAY_SECS = 0.2
# Seti waits 30 s for the answer; a provider slower than this is taken unchecked, as at the start.
CHECK_TIMEOUT_SECS = 20.0

Check = Callable[[Settings], Awaitable[str | None]]


class ProviderError(Exception):
    """Why the EA will not run on a provider Seti sent; the text carries no key."""


@dataclass(frozen=True, repr=False)
class Provider:
    """One provider from Seti; equal values mean nothing changed, so the EA need not restart."""

    kind: str
    api: str
    base_url: str
    model: str
    effort: str
    key: str

    def __repr__(self) -> str:
        return f"Provider(kind={self.kind!r}, api={self.api!r}, model={self.model!r}, effort={self.effort!r})"


@dataclass
class SocketState:
    """The socket Seti reaches the EA on, and why the EA cannot serve it or its TCP health port,
    for its health."""

    path: str | None = None
    problem: str | None = None
    tcp_problem: str | None = None


@dataclass(frozen=True)
class Offered:
    """What the EA did with a provider: whether it restarts, and a host file problem it found."""

    restarting: bool
    problem: str | None = None


def _text(body: Mapping[str, Any], name: str) -> str:
    value = body.get(name)
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > FIELD_MAX:
        raise ProviderError(f"{name} must be text")
    return value.strip()


def _choice(body: Mapping[str, Any], name: str, allowed: tuple[str, ...]) -> str:
    value = _text(body, name)
    if value not in allowed:
        raise ProviderError(f"{name} must be one of {', '.join(allowed)}")
    return value


def url_host(base_url: str) -> str:
    """The host and port this process's HTTP client sends a base URL's requests to."""
    parts = urlsplit(base_url)
    name = parts.hostname or ""
    host = f"[{name}]" if ":" in name else name
    return host if parts.port is None else f"{host}:{parts.port}"


def _base_url(body: Mapping[str, Any], kind: str) -> str:
    """The endpoint's base URL, refused unless its host is the one Seti checked and shows."""
    if kind == "openai":
        if _text(body, "host") != OPENAI_HOST:
            raise ProviderError("host does not match the provider")
        return ""
    base_url = _text(body, "base_url")
    if urlsplit(base_url).scheme not in ("http", "https"):
        raise ProviderError("base_url must be an http or https URL")
    if url_host(base_url) != _text(body, "host"):
        raise ProviderError("base_url does not go to the host Seti checked")
    return base_url


def parse_provider(body: Mapping[str, Any]) -> Provider | None:
    """The provider in Seti's body; None when Seti says to use the host file."""
    source = body.get("source")
    if source == PROVIDER_HOST:
        return None
    if source != PROVIDER_SETI:
        raise ProviderError("source must be seti or host")
    kind = _choice(body, "kind", KINDS)
    provider = Provider(
        kind=kind,
        api=_choice(body, "api", LLM_APIS),
        base_url=_base_url(body, kind),
        model=_text(body, "model"),
        effort=_choice(body, "effort", EFFORTS),
        key=_text(body, "key"),
    )
    if provider.model == "" or provider.key == "":
        raise ProviderError("model and key are both needed")
    return provider


def apply_provider(base: Settings, provider: Provider | None) -> Settings:
    """The settings the EA runs on: the host file's, with every model setting Seti's when one is saved."""
    if provider is None:
        return base
    return replace(
        base,
        provider_source=PROVIDER_SETI,
        llm_api=provider.api,
        llm_base_url=provider.base_url,
        llm_api_key=provider.key,
        model=provider.model,
        text_model="",
        think_model=provider.model,
        reasoning_effort=provider.effort,
        think_effort=provider.effort,
    )


async def _checked(candidate: Settings, check: Check) -> str | None:
    """Why the settings cannot run; a provider slower than CHECK_TIMEOUT_SECS passes unchecked."""
    if candidate.config_error is not None:
        return candidate.config_error
    try:
        async with asyncio.timeout(CHECK_TIMEOUT_SECS):
            problem = await check(candidate)
    except TimeoutError:
        logger.warning(f"EA model endpoint {candidate.llm_host} not checked: no answer in time")
        return None
    return None if problem is None else scrub(problem, secrets_of(candidate))


class Supervisor:
    """Holds the provider in use and restarts the EA's server in this process when it changes."""

    def __init__(
        self, base: Settings, check: Check = check_provider, host_check: Check = check_endpoint
    ) -> None:
        self.base = base
        self.provider: Provider | None = None
        self.pending: tuple[Provider | None] | None = None
        self._check = check
        self._host_check = host_check
        self._lock = asyncio.Lock()
        self.failed = False
        self._stop: Callable[[], None] | None = None
        self._stopping = False

    @property
    def settings(self) -> Settings:
        return apply_provider(self.base, self.provider)

    def _schedule_stop(self) -> None:
        if self._stop is not None and not self._stopping:
            self._stopping = True
            asyncio.get_running_loop().call_later(RESTART_DELAY_SECS, self._stop)

    def serving(self, stop: Callable[[], None]) -> None:
        """Names how to stop the server now running; a change that came meanwhile restarts it."""
        self._stop = stop
        self._stopping = False
        if self.pending is not None:
            self._schedule_stop()

    def take(self) -> bool:
        """Moves to the provider a change asked for; False when no restart is due."""
        if self.pending is None:
            return False
        (self.provider,) = self.pending
        self.pending = None
        return True

    async def offer(self, provider: Provider | None) -> Offered:
        """Takes the provider and schedules a restart onto it, one offer at a time.

        A provider that fails its check is refused. Going back to the host file is never refused,
        so a removed key always leaves this process; a problem the host file has is reported.
        """
        async with self._lock:
            if provider == (self.provider if self.pending is None else self.pending[0]):
                return Offered(restarting=False)
            candidate = apply_provider(self.base, provider)
            problem = await _checked(candidate, self._check if provider is not None else self._host_check)
            if problem is not None and provider is not None:
                raise ProviderError(problem)
            self.pending = (provider,)
            logger.info(
                f"EA restarts on {candidate.llm_api} at {candidate.llm_host} with model {candidate.model}"
            )
            self._schedule_stop()
            return Offered(restarting=True, problem=problem)

    async def host_problem(self) -> str | None:
        """Why the host file's settings cannot run, as the EA checked them before Settings could win."""
        return await _checked(self.base, self._host_check)
