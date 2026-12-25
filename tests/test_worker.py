"""TASK-003: entrypoint worker, apagado limpio y watchdog de stdin."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _http_request(url: str, method: str = "GET", headers: dict | None = None):
    request = urllib.request.Request(url, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            return response.status, response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8")


def _wait_health(port: int, proc: subprocess.Popen, timeout: float = 30.0):
    deadline = time.time() + timeout
    last_error = None
    while time.time() < deadline:
        if proc.poll() is not None:
            out, err = proc.communicate(timeout=5)
            raise AssertionError(
                f"worker terminó antes de tiempo (code={proc.returncode}):\n"
                f"stdout={out.decode(errors='replace')}\nstderr={err.decode(errors='replace')}"
            )
        try:
            status, body = _http_request(f"http://127.0.0.1:{port}/health")
            if status in (200, 503):
                return status, json.loads(body)
        except Exception as exc:  # noqa: BLE001 - servidor aún arrancando
            last_error = exc
        time.sleep(0.2)
    raise AssertionError(f"timeout esperando /health en {port}: {last_error}")


@pytest.fixture
def start_worker(tmp_path):
    processes: list[subprocess.Popen] = []

    def _start(**extra_env):
        port = _free_port()
        env = os.environ.copy()
        for key in (
            "IRIS_DB_PATH",
            "IRIS_RESOURCE_DIR",
            "IRIS_MODELS_DIR",
            "IRIS_API_KEY",
            "IRIS_ADMIN_KEY",
            "IRIS_SESSION_TOKEN",
            "IRIS_STDIN_WATCHDOG",
        ):
            env.pop(key, None)
        env.update(
            {
                "IRIS_HOST": "127.0.0.1",
                "IRIS_PORT": str(port),
                "IRIS_DATA_DIR": str(tmp_path / "data"),
                "IRIS_PRELOAD_MODEL": "0",
                "PYTHONUNBUFFERED": "1",
            }
        )
        env.update(extra_env)
        proc = subprocess.Popen(
            [sys.executable, str(ROOT / "iris_worker.py")],
            cwd=str(tmp_path),
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        processes.append(proc)
        return proc, port

    yield _start
    for proc in processes:
        if proc.poll() is None:
            proc.kill()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass


def test_worker_health_and_http_shutdown(start_worker):
    token = "token-secreto-no-loguear"
    proc, port = start_worker(IRIS_SESSION_TOKEN=token)

    status, health = _wait_health(port, proc)
    # 200 en disco sano; 503 degradado si el disco de la máquina está por
    # debajo del 10 % libre. En ambos casos el worker está listo.
    assert status in (200, 503)
    assert health["ready"] is True
    assert health["checks"]["database"] == "ok"
    assert health["checks"]["models"] == "ok"
    assert isinstance(health["pid"], int) and health["pid"] > 0
    assert health["api_min"] == "1.0"

    base = f"http://127.0.0.1:{port}"
    assert _http_request(f"{base}/internal/shutdown", method="POST")[0] == 401
    assert (
        _http_request(
            f"{base}/internal/shutdown",
            method="POST",
            headers={"X-Iris-Session": "token-incorrecto"},
        )[0]
        == 401
    )
    assert (
        _http_request(
            f"{base}/internal/shutdown",
            method="POST",
            headers={"X-Iris-Session": token},
        )[0]
        == 202
    )

    assert proc.wait(timeout=5) == 0
    output = (proc.stdout.read() + proc.stderr.read()).decode(errors="replace")
    assert token not in output


def test_worker_shutdown_disabled_without_token(start_worker):
    proc, port = start_worker()
    _wait_health(port, proc)
    status, _ = _http_request(
        f"http://127.0.0.1:{port}/internal/shutdown", method="POST"
    )
    assert status == 404


def test_worker_exits_on_stdin_eof(start_worker):
    proc, port = start_worker()
    _wait_health(port, proc)
    proc.stdin.close()
    assert proc.wait(timeout=5) == 0


def test_worker_version_flag():
    result = subprocess.run(
        [sys.executable, str(ROOT / "iris_worker.py"), "--version"],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0
    assert result.stdout.strip() == "4.0.0"
