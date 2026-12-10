"""Embedding providers.

`hash` is a deterministic local embedder (feature hashing over word unigrams, bigrams and character
trigrams). It needs no network or model download, so the whole product works offline and in tests.
It captures lexical similarity only; configure `openai_compatible` (any /v1/embeddings endpoint,
including Ollama's /v1 on campus) for true semantic embeddings. Changing provider, model or
dimension triggers an automatic re-index on the next start (services/index_sync.py).
"""

import hashlib
import math
import re
from functools import lru_cache

import httpx

from app.core.config import get_settings
from app.services.text import STOPWORDS, tokenize


class Embedder:
    dim: int

    def embed(self, texts: list[str]) -> list[list[float]]:
        raise NotImplementedError


def _bucket(feature: str, dim: int) -> tuple[int, float]:
    h = hashlib.blake2b(feature.encode(), digest_size=8).digest()
    idx = int.from_bytes(h[:4], "little") % dim
    sign = 1.0 if h[4] & 1 else -1.0
    return idx, sign


class HashEmbedder(Embedder):
    def __init__(self, dim: int) -> None:
        self.dim = dim

    def _one(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        words = [w for w in tokenize(text) if w not in STOPWORDS]
        feats: dict[str, float] = {}
        for w in words:
            feats[w] = feats.get(w, 0) + 1.0
            # light stemming so "reports"/"report" collide
            stem = re.sub(r"(ing|ed|es|s)$", "", w) if len(w) > 4 else w
            if stem != w:
                feats[stem] = feats.get(stem, 0) + 0.5
            for i in range(len(w) - 2):
                tri = "#" + w[i : i + 3]
                feats[tri] = feats.get(tri, 0) + 0.15
        for a, b in zip(words, words[1:]):
            key = f"{a}_{b}"
            feats[key] = feats.get(key, 0) + 0.7
        for feat, weight in feats.items():
            idx, sign = _bucket(feat, self.dim)
            vec[idx] += sign * (1.0 + math.log(weight)) if weight >= 1 else sign * weight
        norm = math.sqrt(sum(v * v for v in vec))
        if norm == 0:
            vec[0] = 1.0  # avoid zero vectors (undefined cosine distance)
            return vec
        return [v / norm for v in vec]

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._one(t) for t in texts]


class OpenAICompatibleEmbedder(Embedder):
    def __init__(self, base_url: str, model: str, api_key: str, dim: int) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.dim = dim

    def embed(self, texts: list[str]) -> list[list[float]]:
        import time

        from app.services import inference

        started, ok = time.monotonic(), False
        try:
            out = self._embed(texts)
            ok = True
            return out
        finally:
            inference.record("embed", self.model, started, input_chars=sum(len(t) for t in texts), ok=ok)

    def _embed(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        with httpx.Client(timeout=60) as client:
            for i in range(0, len(texts), 64):
                resp = client.post(
                    f"{self.base_url}/embeddings",
                    json={"model": self.model, "input": texts[i : i + 64]},
                    headers=headers,
                )
                resp.raise_for_status()
                data = sorted(resp.json()["data"], key=lambda d: d["index"])
                for d in data:
                    if len(d["embedding"]) != self.dim:
                        raise ValueError(
                            f"Embedding dimension {len(d['embedding'])} != EMBEDDING_DIM {self.dim}"
                        )
                    out.append(d["embedding"])
        return out


@lru_cache
def get_embedder() -> Embedder:
    s = get_settings()
    if s.embedding_provider == "openai_compatible":
        return OpenAICompatibleEmbedder(s.embedding_base_url, s.embedding_model, s.embedding_api_key, s.embedding_dim)
    return HashEmbedder(s.embedding_dim)
