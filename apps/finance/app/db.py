from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import asyncpg

from .config import settings


_pool: asyncpg.Pool | None = None

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db", "host.docker.internal"}


def _dsn_for_asyncpg() -> str:
    """Return a DSN asyncpg understands.

    Neon (and some other providers) append ``channel_binding=require`` for libpq
    clients. asyncpg sends unrecognised query parameters to the server as
    startup settings, so the parameter is stripped here. ``sslmode`` is a
    parameter asyncpg does understand and is preserved.
    """
    parts = urlsplit(settings.database_url)
    query = [
        (key, value)
        for key, value in parse_qsl(parts.query, keep_blank_values=True)
        if key.lower() != "channel_binding"
    ]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _ssl_setting() -> bool | str:
    """Enable TLS for managed databases; keep local development unencrypted."""
    configured = settings.database_ssl
    if configured in {"disable", "off", "false", "0"}:
        return False
    if configured in {"allow", "prefer", "require", "verify-ca", "verify-full"}:
        return configured

    host = (urlsplit(settings.database_url).hostname or "").lower()
    return False if host in _LOCAL_HOSTS else "require"


async def init_pool() -> None:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            dsn=_dsn_for_asyncpg(),
            min_size=1,
            max_size=5,
            command_timeout=10,
            timeout=5,
            ssl=_ssl_setting(),
        )


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_pool() -> asyncpg.Pool:
    if _pool is None:
        raise RuntimeError("Database pool is not initialised")
    return _pool


async def database_ready() -> bool:
    try:
        pool = get_pool()
        async with pool.acquire() as connection:
            await connection.fetchval("SELECT 1")
        return True
    except Exception:
        return False
