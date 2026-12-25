"""Exporta modelos YOLO ``.pt`` a OpenVINO para usarlos en tiempo de ejecución.

Requiere el extra opcional de exportación (Ultralytics + PyTorch CPU):

    uv run --extra export python scripts/export_openvino.py models/best.pt
    uv run --extra export python scripts/export_openvino.py --all
    uv run --extra export python scripts/export_openvino.py --watch
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.detection.model_export import (
    ExportDependencyError,
    ExportLockError,
    export_single_model,
    sync_models,
    watch_models,
)
from src.detection.model_registry import MODELS_DIR


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Exporta modelos YOLO .pt a OpenVINO de forma atómica. "
            "El runtime de inferencia no instala PyTorch."
        )
    )
    parser.add_argument(
        "models",
        nargs="*",
        help="Ruta(s) a modelos .pt, por ejemplo models/best.pt",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Exporta todos los .pt de la carpeta de modelos.",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Sincroniza la carpeta de modelos una sola vez (igual que --all).",
    )
    parser.add_argument(
        "--watch",
        action="store_true",
        help="Vigila la carpeta y exporta automáticamente los .pt nuevos o modificados.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-exporta aunque la exportación actual esté actualizada.",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=4.0,
        help="Intervalo en segundos para --watch (por defecto: 4).",
    )
    parser.add_argument(
        "--models-dir",
        default=None,
        help=f"Carpeta de modelos (por defecto: {MODELS_DIR} para --all/--watch).",
    )
    parser.add_argument(
        "--imgsz",
        type=int,
        default=None,
        help="Resolución de entrada opcional; por defecto la del modelo.",
    )
    parser.add_argument(
        "--dynamic",
        action="store_true",
        help="Exportar con formas dinámicas (desactiva algunas optimizaciones).",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Muestra logs detallados.",
    )
    return parser


def _configure_logging(verbose: bool) -> None:
    logging.basicConfig(
        level=logging.DEBUG if verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


def _print_outcomes(outcomes, *, show_skipped: bool = True) -> int:
    failures = 0
    for outcome in outcomes:
        if outcome.status == "exported":
            print(f"[exportado] {outcome.model} -> {outcome.model_dir}")
        elif outcome.status == "skipped":
            if show_skipped:
                print(f"[actualizado] {outcome.model}")
        else:
            failures += 1
            print(f"[error] {outcome.model}: {outcome.error}", file=sys.stderr)
    return 1 if failures else 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    _configure_logging(args.verbose)

    models_dir = Path(args.models_dir) if args.models_dir else None
    use_folder_mode = args.watch or args.all or args.once

    if args.watch and args.models:
        parser.error("--watch no acepta rutas posicionales; usa --models-dir")
    if not use_folder_mode and not args.models:
        parser.error("indica uno o más modelos .pt o usa --all/--watch")

    try:
        if args.watch:
            watch_models(
                models_dir or MODELS_DIR,
                interval=args.interval,
                force=args.force,
                imgsz=args.imgsz,
                dynamic=args.dynamic,
                on_cycle=lambda outcomes: _print_outcomes(
                    outcomes, show_skipped=False
                ),
            )
            return 0

        if args.all or args.once:
            outcomes = sync_models(
                models_dir or MODELS_DIR,
                force=args.force,
                imgsz=args.imgsz,
                dynamic=args.dynamic,
            )
            return _print_outcomes(outcomes)

        exit_code = 0
        for raw_model in args.models:
            model_path = Path(raw_model)
            if not model_path.exists() and not model_path.is_absolute():
                candidate = REPO_ROOT / raw_model
                if candidate.exists():
                    model_path = candidate
            if not model_path.is_file():
                print(f"No existe el modelo: {raw_model}", file=sys.stderr)
                exit_code = 1
                continue
            print(f"Exportando {model_path} a OpenVINO...")
            target_dir = (
                models_dir if models_dir is not None else model_path.parent
            )
            exported = export_single_model(
                model_path,
                models_dir=target_dir,
                imgsz=args.imgsz,
                dynamic=args.dynamic,
                force=args.force,
            )
            print(f"Modelo exportado en: {exported}")
        return exit_code
    except ExportDependencyError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except ExportLockError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Exportador detenido por el usuario.")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
