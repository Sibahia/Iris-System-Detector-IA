"""Autenticación y autorización mínima de la API (SEC-02).

Modelo:
- Sin ``IRIS_API_KEY`` ni ``IRIS_ADMIN_KEY`` la API queda abierta (modo local/
  desarrollo, compatible con Docker por defecto). En producción debe definirse
  al menos ``IRIS_API_KEY``.
- ``IRIS_API_KEY`` da rol operador (analizar, leer historial/logs).
- ``IRIS_ADMIN_KEY`` da rol administrador (además: ``/configure-email``,
  ``/live/*`` y borrados). Si solo se define una de las dos claves, esa clave
  actúa con ambos roles.
- Credenciales aceptadas: ``X-API-Key``, ``Authorization: Bearer`` o HTTP Basic
  (usuario ``IRIS_AUTH_USER``, por defecto ``iris``; contraseña = clave). Basic
  permite que el navegador envíe la clave tras el challenge sin login propio.

Los endpoints públicos son ``/health``, ``/static/*``, ``/favicon.ico`` e
``/internal/shutdown`` (este último valida su propio token de sesión).
"""

from __future__ import annotations

import base64
import binascii
import hmac
import os
from dataclasses import dataclass

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

PUBLIC_PREFIXES = ("/static/",)
PUBLIC_PATHS = {"/health", "/favicon.ico", "/internal/shutdown"}

ADMIN_EXACT_PATHS = {"/configure-email"}
ADMIN_PREFIXES = ("/live/",)


@dataclass(frozen=True)
class AuthConfig:
    api_key: str
    admin_key: str
    auth_user: str

    @property
    def enabled(self) -> bool:
        return bool(self.api_key or self.admin_key)

    def operator_key(self) -> str:
        # Si solo hay admin, esta vale para todo.
        return self.api_key or self.admin_key

    def admin_key_value(self) -> str:
        # Si solo hay operador, esta vale para todo.
        return self.admin_key or self.api_key


def get_auth_config() -> AuthConfig:
    return AuthConfig(
        api_key=os.getenv("IRIS_API_KEY", "").strip(),
        admin_key=os.getenv("IRIS_ADMIN_KEY", "").strip(),
        auth_user=os.getenv("IRIS_AUTH_USER", "iris").strip() or "iris",
    )


def _match(candidate: str, expected: str) -> bool:
    if not candidate or not expected:
        return False
    return hmac.compare_digest(candidate, expected)


def _bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    return None


def extract_credentials(request: Request, auth_user: str = "iris") -> tuple[str | None, bool]:
    """Devuelve ``(clave, es_basic_valido_por_usuario)``."""
    header_key = request.headers.get("x-api-key")
    if header_key:
        return header_key.strip(), True

    bearer = _bearer_token(request)
    if bearer:
        return bearer, True

    header = request.headers.get("authorization", "")
    if header.lower().startswith("basic "):
        raw = header[6:].strip()
        try:
            decoded = base64.b64decode(raw, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            return None, False
        username, sep, password = decoded.partition(":")
        if not sep:
            return None, False
        return password, hmac.compare_digest(username, auth_user)
    return None, True


def resolve_role(request: Request, config: AuthConfig) -> str | None:
    """Devuelve ``admin``, ``operator`` o ``None`` si no hay credencial válida."""
    key, user_ok = extract_credentials(request, config.auth_user)
    if not key or not user_ok:
        return None
    admin_key = config.admin_key_value()
    if _match(key, admin_key):
        return "admin"
    if _match(key, config.operator_key()):
        return "operator"
    return None


def is_public_path(path: str) -> bool:
    if path in PUBLIC_PATHS:
        return True
    return any(path.startswith(prefix) for prefix in PUBLIC_PREFIXES)


def requires_admin(path: str, method: str) -> bool:
    if path in ADMIN_EXACT_PATHS:
        return True
    if method.upper() == "DELETE":
        return True
    return any(path.startswith(prefix) for prefix in ADMIN_PREFIXES)


class AuthMiddleware(BaseHTTPMiddleware):
    """Protege todas las rutas salvo la allowlist pública."""

    async def dispatch(self, request: Request, call_next):
        config = get_auth_config()
        if not config.enabled:
            return await call_next(request)

        path = request.url.path
        if is_public_path(path):
            return await call_next(request)

        role = resolve_role(request, config)
        if role is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Autenticación requerida"},
                headers={"WWW-Authenticate": 'Basic realm="Iris", charset="UTF-8"'},
            )

        if requires_admin(path, request.method) and role != "admin":
            return JSONResponse(
                status_code=403,
                content={"detail": "Permisos de administrador requeridos"},
            )

        request.state.iris_role = role
        return await call_next(request)
