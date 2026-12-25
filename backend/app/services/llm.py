"""LLM providers behind one small streaming interface.

- AnthropicLLM: Claude via the official SDK (streaming, server-side refusal fallbacks).
- ModaiRuntimeLLM: the existing MODAI model served behind an OpenAI-compatible /chat/completions
  endpoint (MODAI_BASE_URL). Swap in a native client here if the runtime exposes a different API.
- LocalLLM: no model configured. `generative` is False and callers fall back to extractive output
  built from retrieved passages, clearly labelled as such.
"""

import json
import logging
import os
from collections.abc import Iterator
from functools import lru_cache

import httpx

from app.core.config import get_settings

log = logging.getLogger("modai.llm")


class LLMError(Exception):
    pass


class LLM:
    name = "base"
    generative = True

    def stream(self, system: str, messages: list[dict], max_tokens: int | None = None) -> Iterator[str]:
        raise NotImplementedError

    def complete(self, system: str, messages: list[dict], max_tokens: int | None = None) -> str:
        return "".join(self.stream(system, messages, max_tokens))


class AnthropicLLM(LLM):
    name = "anthropic"

    def __init__(self, api_key: str | None, model: str, effort: str, fallbacks: bool) -> None:
        import anthropic

        self._anthropic = anthropic
        # With no explicit key the SDK resolves ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / profiles itself.
        self.client = anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic()
        self.model = model
        self.effort = effort
        self.fallbacks = fallbacks

    def stream(self, system: str, messages: list[dict], max_tokens: int | None = None) -> Iterator[str]:
        a = self._anthropic
        kwargs: dict = {
            "model": self.model,
            "max_tokens": max_tokens or get_settings().llm_max_tokens,
            "system": system,
            "messages": messages,
            "output_config": {"effort": self.effort},
        }
        if self.fallbacks:
            # On a safety-classifier decline the API re-runs the request on a fallback model.
            kwargs["betas"] = ["server-side-fallback-2026-07-01"]
            kwargs["fallbacks"] = "default"
        try:
            with self.client.beta.messages.stream(**kwargs) as stream:
                yield from stream.text_stream
                final = stream.get_final_message()
        except a.RateLimitError as exc:
            raise LLMError("The AI provider is rate limiting requests. Try again shortly.") from exc
        except a.AuthenticationError as exc:
            raise LLMError("The AI provider rejected the configured credentials.") from exc
        except a.APIStatusError as exc:
            log.warning("anthropic error %s", exc.status_code)
            raise LLMError(f"The AI provider returned an error ({exc.status_code}).") from exc
        except a.APIConnectionError as exc:
            raise LLMError("Could not reach the AI provider.") from exc
        if final.stop_reason == "refusal":
            yield "\n\n_The model declined to complete this request._"
        elif final.stop_reason == "max_tokens":
            yield "\n\n_Response truncated at the length limit._"


class ModaiRuntimeLLM(LLM):
    name = "modai"

    def __init__(self, base_url: str, model: str, api_key: str, fixed: bool = False) -> None:
        self.fixed = fixed  # connected in the admin console: always this model
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key

    def current_model(self) -> str:
        """The operator can switch the chat model in the admin console without a restart."""
        if self.fixed:
            return self.model
        from app.services import platform

        try:
            return platform.get("chat_model") or self.model
        except Exception:
            return self.model

    def stream(self, system: str, messages: list[dict], max_tokens: int | None = None) -> Iterator[str]:
        from app.services.inference import timed_stream

        model = self.current_model()
        chars = len(system) + sum(len(m.get("content") or "") for m in messages)
        yield from timed_stream("chat", model, chars, self._stream(model, system, messages, max_tokens))

    def _stream(self, model: str, system: str, messages: list[dict], max_tokens: int | None) -> Iterator[str]:
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        body = {
            "model": model,
            "stream": True,
            # OpenAI's own service renamed this field; everything compatible with it still takes the old one.
            "max_completion_tokens" if "//api.openai.com" in self.base_url else "max_tokens": max_tokens or get_settings().llm_max_tokens,
            "messages": [{"role": "system", "content": system}, *messages],
        }
        try:
            with httpx.Client(timeout=httpx.Timeout(get_settings().llm_timeout_seconds, connect=10)) as client:
                with client.stream("POST", f"{self.base_url}/chat/completions", json=body, headers=headers) as r:
                    if r.status_code in (401, 403):
                        raise LLMError("The model server rejected the key.")
                    if r.status_code == 429:
                        raise LLMError("The model server is limiting requests, or the account is out of credit. Try again shortly.")
                    if r.status_code >= 400:
                        raise LLMError(f"The model server returned an error ({r.status_code}). Check that the model {model!r} is available there.")
                    for line in r.iter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            break
                        try:
                            delta = json.loads(data)["choices"][0].get("delta", {}).get("content")
                        except (json.JSONDecodeError, KeyError, IndexError):
                            continue
                        if delta:
                            yield delta
        except httpx.HTTPError as exc:
            raise LLMError("Could not reach the model server.") from exc


class LocalLLM(LLM):
    name = "local"
    generative = False

    def stream(self, system: str, messages: list[dict], max_tokens: int | None = None) -> Iterator[str]:
        raise LLMError("No language model is configured.")


def get_llm() -> LLM:
    """The model connected in the admin console, otherwise the one the environment configures."""
    from app.services import ai_connection

    return ai_connection.active() or environment_llm()


@lru_cache
def environment_llm() -> LLM:
    s = get_settings()
    provider = s.llm_provider
    has_external_key = bool(s.anthropic_api_key or os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))
    if provider == "auto":
        if s.modai_base_url:
            provider = "modai"
        elif has_external_key and s.allow_external_ai:
            provider = "anthropic"
        else:
            provider = "local"
    if provider == "anthropic" and not s.allow_external_ai:
        log.warning("LLM_PROVIDER=anthropic ignored: ALLOW_EXTERNAL_AI is false; using extractive answers")
        provider = "local"
    if provider == "anthropic":
        return AnthropicLLM(s.anthropic_api_key or None, s.anthropic_model, s.anthropic_effort, s.anthropic_refusal_fallbacks)
    if provider == "modai":
        return ModaiRuntimeLLM(s.modai_base_url, s.modai_model, s.modai_api_key)
    return LocalLLM()
