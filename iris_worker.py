#!/usr/bin/env python3
"""Entrypoint delgado del worker de escritorio (sidecar).

Ejecuta Uvicorn programáticamente (un solo proceso, sin reload/debug) para
poder señalizar ``server.should_exit`` desde ``POST /internal/shutdown`` y
desde el watchdog de stdin. Host/puerto salen de ``IRIS_HOST``/``IRIS_PORT``.
"""

from __future__ import annotations

import argparse
import os
import sys

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)
SRC_DIR = os.path.join(ROOT_DIR, "src")
if os.path.isfile(os.path.join(SRC_DIR, "config.py")) and SRC_DIR not in sys.path:
    sys.path.insert(0, SRC_DIR)


def _prepare_frozen_environment() -> None:
    """Ajusta rutas cuando se ejecuta el binario empaquetado (PyInstaller)."""
    if not getattr(sys, "frozen", False):
        return
    bundle_dir = getattr(sys, "_MEIPASS", ROOT_DIR)
    os.environ.setdefault("IRIS_RESOURCE_DIR", bundle_dir)
    if not os.getenv("IRIS_DATA_DIR", "").strip():
        # Fallback razonable si se lanza sin supervisor (smoke manual).
        if sys.platform.startswith("win"):
            base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
            data_dir = os.path.join(base, "com.sibahia.iris")
        else:
            base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
            data_dir = os.path.join(base, "com.sibahia.iris")
        os.environ["IRIS_DATA_DIR"] = data_dir


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Iris System Detector worker")
    parser.add_argument(
        "--version",
        action="store_true",
        help="Imprime la versión y sale",
    )
    parser.add_argument(
        "--no-stdin-watchdog",
        action="store_true",
        help="Desactiva el apagado por EOF de stdin",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    _prepare_frozen_environment()

    try:
        from src.config import APP_VERSION, ensure_runtime_dirs, get_settings
        from src.runtime import request_shutdown, set_server, start_stdin_watchdog
    except ImportError:  # pragma: no cover - ejecución con src/ en sys.path
        from config import APP_VERSION, ensure_runtime_dirs, get_settings
        from runtime import request_shutdown, set_server, start_stdin_watchdog

    if args.version:
        print(APP_VERSION)
        return 0

    settings = get_settings()
    ensure_runtime_dirs(settings)

    import uvicorn

    from app import app

    config = uvicorn.Config(
        app,
        host=settings.host,
        port=settings.port,
        workers=1,
        reload=False,
        log_level=str(settings.log_level).lower(),
        timeout_graceful_shutdown=5,
        access_log=False,
    )
    server = uvicorn.Server(config)
    set_server(server)

    watchdog_enabled = not args.no_stdin_watchdog
    env_watchdog = os.getenv("IRIS_STDIN_WATCHDOG")
    if env_watchdog is not None and env_watchdog.strip().lower() in {"0", "false", "no", "off"}:
        watchdog_enabled = False
    if watchdog_enabled:
        start_stdin_watchdog(lambda: request_shutdown("stdin-eof"))

    try:
        server.run()
    except KeyboardInterrupt:  # pragma: no cover - consola interactiva
        request_shutdown("keyboard-interrupt")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
