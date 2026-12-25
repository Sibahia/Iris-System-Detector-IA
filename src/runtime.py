"""Estado de ejecución del worker de escritorio (apagado limpio y stdin)."""

from __future__ import annotations

import logging
import sys
import threading
from typing import Any, Callable

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_server: Any = None
_shutdown_event = threading.Event()
_reason: str | None = None


def set_server(server: Any) -> None:
    """Registra la instancia de ``uvicorn.Server`` del worker."""
    global _server
    with _lock:
        _server = server


def request_shutdown(reason: str = "api") -> bool:
    """Solicita apagado limpio; es idempotente y seguro desde cualquier hilo."""
    global _reason
    with _lock:
        first = not _shutdown_event.is_set()
        if first:
            _reason = reason
            _shutdown_event.set()
        server = _server
    if first:
        logger.info("Apagado limpio solicitado (%s)", reason)
    if server is not None:
        server.should_exit = True
    return first


def is_shutdown_requested() -> bool:
    return _shutdown_event.is_set()


def shutdown_reason() -> str | None:
    return _reason


def reset_runtime_state() -> None:
    """Reinicia el estado global (tests)."""
    global _server, _reason
    with _lock:
        _server = None
        _reason = None
        _shutdown_event.clear()


def start_stdin_watchdog(
    on_eof: Callable[[], None] | None = None,
    stream=None,
) -> threading.Thread | None:
    """Hilo daemon que dispara ``on_eof`` cuando stdin alcanza EOF.

    Se omite si stdin es una terminal interactiva (para no consumir teclado) o
    no existe. Pensado para el pipe que mantiene abierto el supervisor (Rust).
    """
    source = stream if stream is not None else sys.stdin
    if source is None:
        return None
    try:
        if hasattr(source, "isatty") and source.isatty():
            return None
    except Exception:  # noqa: BLE001 - stdin cerrado o no inspeccionable
        return None

    callback = on_eof or (lambda: request_shutdown("stdin-eof"))

    def _watch() -> None:
        try:
            while True:
                chunk = source.readline()
                if chunk == "" or chunk is None:
                    break
        except Exception:  # noqa: BLE001 - pipe roto
            pass
        try:
            callback()
        except Exception:  # noqa: BLE001
            logger.exception("Error en el callback del watchdog de stdin")

    thread = threading.Thread(target=_watch, name="iris-stdin-watchdog", daemon=True)
    thread.start()
    return thread
