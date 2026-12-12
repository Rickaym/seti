"""The EA's model provider as the user set it in Seti, which wins over the host file while it is saved.

Seti sends it to the EA's own `PUT /provider` with the EA's token, when the user saves or removes it
and when the EA asks on start. The key lives only in Seti's sealed store and this process's memory.
"""

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any
from urllib.parse import urlparse

from loguru import logger

from seti_ea.config import LLM_APIS, PROVIDER_HOST, PROVIDER_SETI, Settings
from seti_ea.llm import check_endpoint
from seti_ea.redact import scrub, secrets_of

KINDS = ("openai", "endpoint")
EFFORTS = ("default", "none", "low", "medium", "high")
FIELD_MAX = 4096
# Lets the answer to Seti leave before the server stops for the restart.
RESTART_DELAY_SECS = 0.2
# Seti waits 30 s for the answer; a provider slower than this is taken unchecked, as at the start.
CHECK_TIMEOUT_SECS = 20.0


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


def parse_provider(body: Mapping[str, Any]) -> Provider | None:
    """The provider in Seti's body; None when Seti says to use the host file."""
    source = body.get("source")
    if source == PROVIDER_HOST:
        return None
    if source != PROVIDER_SETI:
        raise ProviderError("source must be seti or host")
    kind = _choice(body, "kind", KINDS)
    base_url = _text(body, "base_url") if kind == "endpoint" else ""
    if kind == "endpoint" and urlparse(base_url).scheme not in ("http", "https"):
        raise ProviderError("base_url must be an http or https URL")
    provider = Provider(
        kind=kind,
        api=_choice(body, "api", LLM_APIS),
        base_url=base_url,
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
    )


class Supervisor:
    """Holds the provider in use and restarts the EA's server in this process when it changes."""

    def __init__(
        self, base: Settings, check: Callable[[Settings], Awaitable[str | None]] = check_endpoint
    ) -> None:
        self.base = base
        self.provider: Provider | None = None
        self.pending: tuple[Provider | None] | None = None
        self._check = check
        self._stop: Callable[[], None] | None = None
        self._stopping = False

    @property
    def settings(self) -> Settings:
        return apply_provider(self.base, self.provider)

    def serving(self, stop: Callable[[], None]) -> None:
        """Names how to stop the server now running, so a change can restart it."""
        self._stop = stop
        self._stopping = False

    def take(self) -> bool:
        """Moves to the provider a change asked for; False when no restart is due."""
        if self.pending is None:
            return False
        (self.provider,) = self.pending
        self.pending = None
        return True

    async def offer(self, provider: Provider | None) -> bool:
        """Takes the provider and schedules a restart onto it; False when it is the one in use."""
        if provider == (self.provider if self.pending is None else self.pending[0]):
            return False
        candidate = apply_provider(self.base, provider)
        try:
            async with asyncio.timeout(CHECK_TIMEOUT_SECS):
                problem = candidate.config_error or await self._check(candidate)
        except TimeoutError:
            logger.warning(f"EA model endpoint {candidate.llm_host} not checked: no answer in time")
            problem = None
        if problem is not None:
            raise ProviderError(scrub(problem, secrets_of(candidate)))
        self.pending = (provider,)
        logger.info(
            f"EA restarts on {candidate.llm_api} at {candidate.llm_host} with model {candidate.model}"
        )
        if self._stop is not None and not self._stopping:
            self._stopping = True
            asyncio.get_running_loop().call_later(RESTART_DELAY_SECS, self._stop)
        return True
