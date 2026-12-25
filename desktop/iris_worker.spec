# -*- mode: python ; coding: utf-8 -*-
"""Spec de PyInstaller para el sidecar de escritorio (--onedir).

Construye `dist/iris-worker/iris-worker(.exe)` con código Python, plantillas,
estáticos read-only, modelos OpenVINO pre-exportados, metadatos y binario
ffmpeg de imageio-ffmpeg. Excluye resultados de desarrollo y exportación ML.
"""

from pathlib import Path

from PyInstaller.utils.hooks import (
    collect_all,
    collect_data_files,
    collect_dynamic_libs,
    collect_submodules,
)

ROOT = Path(SPECPATH).resolve().parent  # repo root (desktop/.. )

datas = []
binaries = []
hiddenimports = []

# Plantillas y estáticos read-only (sin medios generados).
templates_dir = ROOT / "templates"
if templates_dir.is_dir():
    datas.append((str(templates_dir), "templates"))

static_dir = ROOT / "static"
if static_dir.is_dir():
    for sub in ("css", "js", "fonts"):
        sub_dir = static_dir / sub
        if sub_dir.is_dir():
            datas.append((str(sub_dir), f"static/{sub}"))
    for extra in ("style.css",):
        extra_file = static_dir / extra
        if extra_file.is_file():
            datas.append((str(extra_file), "static"))

# Modelos OpenVINO pre-exportados + configuración; nunca .pt ni estado local.
models_dir = ROOT / "models"
if models_dir.is_dir():
    pt_files = sorted(models_dir.glob("*.pt"))
    missing = []
    for pt in pt_files:
        export_dir = models_dir / f"{pt.stem}_openvino_model"
        if not export_dir.is_dir():
            missing.append(pt.name)
        else:
            datas.append((str(export_dir), f"models/{export_dir.name}"))
    if missing:
        raise SystemExit(
            "Faltan exportaciones OpenVINO para: " + ", ".join(missing) +
            ". Ejecuta 'python scripts/export_openvino.py --all' antes de compilar."
        )
    for export_dir in sorted(models_dir.glob("*_openvino_model")):
        dest = f"models/{export_dir.name}"
        if not any(dest == item[1] for item in datas):
            datas.append((str(export_dir), dest))
    for filename in ("model_config.json",):
        candidate = models_dir / filename
        if candidate.is_file():
            datas.append((str(candidate), "models"))
    export_count = len({item[1] for item in datas if item[1].startswith("models/")})
    if export_count == 0:
        raise SystemExit(
            "No hay modelos OpenVINO pre-exportados en models/. "
            "Ejecuta 'python scripts/export_openvino.py --all' antes de compilar."
        )

# imageio-ffmpeg (binario ffmpeg incluido en el paquete).
for package in ("imageio_ffmpeg",):
    try:
        pkg_datas, pkg_binaries, pkg_hidden = collect_all(package)
        datas += pkg_datas
        binaries += pkg_binaries
        hiddenimports += pkg_hidden
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"No se pudo recolectar {package}: {exc}") from exc

# OpenVINO Runtime (librerías nativas + submódulos).
binaries += collect_dynamic_libs("openvino")
datas += collect_data_files("openvino")
hiddenimports += collect_submodules("openvino")

# Paquetes propios importados dinámicamente por app.py (vía src/ en sys.path).
for package in ("detection", "storage", "logs", "alerts"):
    try:
        hiddenimports += collect_submodules(package)
    except Exception:  # noqa: BLE001 - puede no existir según layout
        pass
try:
    hiddenimports += collect_submodules("src")
except Exception:  # noqa: BLE001
    pass

# Uvicorn ejecutado programáticamente usa imports dinámicos.
hiddenimports += [
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "imageio.plugins.ffmpeg",
]

excludes = [
    "torch",
    "torchvision",
    "ultralytics",
    "tkinter",
    "matplotlib",
    "seaborn",
    "plotly",
    "pandas",
    "polars",
    "statsmodels",
    "scipy",
    "jupyter",
    "notebook",
    "ipykernel",
    "IPython",
    "pytest",
    "tests",
]

a = Analysis(
    [str(ROOT / "iris_worker.py")],
    pathex=[str(ROOT), str(ROOT / "src")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="iris-worker",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="iris-worker",
)
