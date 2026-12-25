#!/usr/bin/env bash
# Construye el sidecar Python del escritorio con PyInstaller (--onedir).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${PYTHON:-}"
if [[ -z "$PYTHON" ]]; then
  if [[ -x "$ROOT/.venv/bin/python" ]]; then
    PYTHON="$ROOT/.venv/bin/python"
  elif [[ -x "$ROOT/venv/bin/python" ]]; then
    PYTHON="$ROOT/venv/bin/python"
  else
    PYTHON="python3"
  fi
fi

if ! "$PYTHON" -c "import PyInstaller" >/dev/null 2>&1; then
  echo "PyInstaller no está instalado en '$PYTHON'. Ejecuta: uv sync --extra dev" >&2
  exit 1
fi

MODELS_DIR="$ROOT/models"
if [[ ! -d "$MODELS_DIR" ]]; then
  echo "No existe la carpeta models/ en $ROOT" >&2
  exit 1
fi

missing=()
while IFS= read -r -d '' pt; do
  stem="$(basename "$pt" .pt)"
  if [[ ! -d "$MODELS_DIR/${stem}_openvino_model" ]]; then
    missing+=("$(basename "$pt")")
  fi
done < <(find "$MODELS_DIR" -maxdepth 1 -type f -name '*.pt' -print0)

if [[ ${#missing[@]} -gt 0 ]]; then
  echo "Faltan exportaciones OpenVINO para: ${missing[*]}. Ejecuta 'python scripts/export_openvino.py --all'." >&2
  exit 1
fi

if [[ "${CLEAN:-0}" == "1" ]]; then
  rm -rf "$ROOT/dist" "$ROOT/build/sidecar"
fi

cd "$ROOT"
"$PYTHON" -m PyInstaller --noconfirm --clean \
  --distpath "$ROOT/dist" \
  --workpath "$ROOT/build/sidecar" \
  "$ROOT/desktop/iris_worker.spec"

ARTIFACT="$ROOT/dist/iris-worker/iris-worker"
if [[ ! -f "$ARTIFACT" ]]; then
  echo "No se encontró el artefacto $ARTIFACT" >&2
  exit 1
fi
SIZE="$(du -sh "$ROOT/dist/iris-worker" | awk '{print $1}')"
echo "Sidecar construido en $ARTIFACT ($SIZE)"
