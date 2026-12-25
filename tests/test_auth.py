"""SEC-02: autenticación y roles de la API."""

import base64

import pytest


@pytest.fixture
def auth_env(monkeypatch):
    monkeypatch.setenv("IRIS_API_KEY", "operator-secret")
    monkeypatch.setenv("IRIS_ADMIN_KEY", "admin-secret")
    monkeypatch.setenv("IRIS_AUTH_USER", "iris")
    return {"operator": "operator-secret", "admin": "admin-secret"}


def test_public_health_without_credentials(client, auth_env):
    response = client.get("/health")
    assert response.status_code in (200, 503)


@pytest.mark.parametrize(
    "path,method",
    [
        ("/models", "get"),
        ("/history", "get"),
        ("/api/logs", "get"),
        ("/", "get"),
        ("/docs", "get"),
    ],
)
def test_protected_routes_require_auth(client, auth_env, path, method):
    response = getattr(client, method)(path)
    assert response.status_code == 401


def test_operator_key_grants_read_access(client, auth_env):
    response = client.get("/models", headers={"X-API-Key": auth_env["operator"]})
    assert response.status_code == 200


def test_bearer_and_basic_auth_are_accepted(client, auth_env):
    bearer = client.get(
        "/models", headers={"Authorization": f"Bearer {auth_env['operator']}"}
    )
    assert bearer.status_code == 200

    raw = base64.b64encode(b"iris:operator-secret").decode("ascii")
    basic = client.get("/models", headers={"Authorization": f"Basic {raw}"})
    assert basic.status_code == 200

    bad_basic = base64.b64encode(b"otro:operator-secret").decode("ascii")
    assert client.get("/models", headers={"Authorization": f"Basic {bad_basic}"}).status_code == 401


@pytest.mark.parametrize(
    "path,method",
    [
        ("/live/cameras", "get"),
        ("/live/start", "post"),
        ("/configure-email", "post"),
        ("/history/999999", "delete"),
        ("/image-history/999999", "delete"),
        ("/stream-history/999999", "delete"),
    ],
)
def test_admin_routes_reject_operator_key(client, auth_env, path, method):
    response = getattr(client, method)(
        path, headers={"X-API-Key": auth_env["operator"]}
    )
    assert response.status_code == 403


def test_admin_key_passes_admin_routes(client, auth_env):
    # 404/200 demuestra que la autorización pasó; el recurso no existe.
    response = client.delete(
        "/history/999999", headers={"X-API-Key": auth_env["admin"]}
    )
    assert response.status_code == 404


def test_single_api_key_has_admin_role(client, monkeypatch):
    monkeypatch.delenv("IRIS_ADMIN_KEY", raising=False)
    monkeypatch.setenv("IRIS_API_KEY", "solo-key")
    response = client.delete("/history/999999", headers={"X-API-Key": "solo-key"})
    assert response.status_code == 404


def test_wrong_key_rejected(client, auth_env):
    response = client.get("/models", headers={"X-API-Key": "incorrecta"})
    assert response.status_code == 401


def test_internal_shutdown_uses_own_session_token(client, auth_env, monkeypatch):
    monkeypatch.setenv("IRIS_SESSION_TOKEN", "session-token")
    # Sin token de sesión -> 401 aunque no haya API key (endpoint público).
    assert client.post("/internal/shutdown").status_code == 401
    # Con token de sesión correcto -> 202 sin necesitar API key.
    assert (
        client.post(
            "/internal/shutdown", headers={"X-Iris-Session": "session-token"}
        ).status_code
        == 202
    )
