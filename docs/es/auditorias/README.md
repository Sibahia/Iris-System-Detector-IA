# Auditorías — Iris System Detector IA

Apartado dedicado a las auditorías técnicas del proyecto (seguridad, correctitud, rendimiento, CI/CD, documentación y entorno de desarrollo). Cada auditoría es un documento fechado con hallazgos identificados de forma estable para poder darles seguimiento.

## Índice de auditorías

| ID | Fecha | Documento | Commit auditado | Críticos | Altos | Medios | Bajos | Estado |
|----|-------|-----------|-----------------|----------|-------|--------|-------|--------|
| AUD-2026-12-24-01 | 2026-12-24 | [Auditoría general](2026-12-24-auditoria-general.md) | `f317fee` (`feature/alejandro`) | 2 | 12 | 17 | 5 | Remediación en curso - 8 resueltos, 13 en progreso, 15 abiertos |
| AUD-2026-12-25-01 | 2026-12-25 | [Bugs de producción: live/cámara, responsive móvil y análisis de imagen](2026-12-25-bugs-live-movil-imagen.md) | `8781651` (`feature/alejandro`) | 0 | 3 | 1 | 0 | Abierta - 4 hallazgos, tareas `TASK-032` a `TASK-035` |

> Estado global (2026-12-25): **40 hallazgos** (2 críticos, 15 altos, 18 medios, 5 bajos) - 8 resueltos, 13 en progreso y 19 abiertos. La auditoría original fue de solo lectura; los cambios de estado y su seguimiento están en cada documento.

### Criterio de aceptación final del usuario

Los hallazgos `BUG-13`, `BUG-14`, `BUG-15` y `CI-04` de la auditoría del 2026-12-25 requieren, además de la verificación automática del agente (tests, build, Playwright/capturas), la **aprobación explícita del usuario como último evaluador**. El checklist y el registro de aprobación están en el [anexo A de esa auditoría](2026-12-25-bugs-live-movil-imagen.md#anexo-a--criterio-de-aceptación-final-del-usuario-último-evaluador). Ninguna tarea de UI/live/imagen pasa a `Resuelto`/`Done` sin ese visto bueno registrado.

## Cómo leer una auditoría

Cada hallazgo tiene:

- **ID estable** con prefijo por categoría (`SEC`, `BUG`, `PERF`, `CI`, `DOC`, `OPEN`, `OPS`). El ID no cambia cuando se corrige el hallazgo; solo cambia su estado.
- **Severidad**: 🔴 Crítica · 🟠 Alta · 🟡 Media · 🔵 Baja.
- **Estado**: `Abierto`, `En progreso`, `Resuelto`, `Riesgo aceptado`.
- **Evidencia**: rutas y líneas del commit auditado (`archivo:línea`).
- **Impacto** y **recomendación** concreta.

La evidencia histórica no se reescribe: si el código cambia, se actualiza el estado y se añade una nota en la sección de seguimiento del documento o en una nueva auditoría.

## Categorías

| Prefijo | Área |
|---------|------|
| `SEC` | Seguridad (secretos, autenticación, XSS, SSRF, validación de entradas, configuración de despliegue) |
| `BUG` | Correctitud funcional y de datos |
| `PERF` | Rendimiento, arquitectura y mantenibilidad |
| `CI` | Integración continua, tests y calidad |
| `DOC` | Documentación y limpieza del repositorio |
| `OPEN` | Entorno de desarrollo OpenCode |
| `OPS` | Operación, despliegue y artefactos locales |

## Antecedentes revisados (`.claude`)

Antes de publicar esta auditoría se revisó la carpeta `.claude/` del proyecto, el historial de git y las sesiones de Claude asociadas:

- **No existía una auditoría previa** en el repositorio ni en `.claude/`.
- `.claude/worktrees/project-structure-analysis-e2a222` es un **worktree antiguo de Claude Code** (~204 MB) en la rama `ai/project-structure-analysis-e2a222`, que apunta a `main` (`269d00e`). Esa rama está por detrás y difiere de `feature/alejandro` (`f317fee`) porque `main` revirtió el PR #20. El worktree está ignorado solo en local por `.git/info/exclude:7`, no por `.gitignore`.
- En `~/.claude/projects/` existe una sesión titulada **“Análisis de estructura del proyecto”** (12 oct 2026) que generó un artifact online llamado *“Iris System Detector IA - Estructura del proyecto”*. Era un documento descriptivo de estructura (no una auditoría), no está guardado en el repo y analizó la versión de `main`, no la rama actual. Terminó con una pregunta pendiente sobre `build new interface/`.
- `stash@{0}` solo contiene un cambio de una línea en `README.md`; no es una auditoría.

Esto queda registrado como hallazgo `OPS-01` en la [Auditoría general](2026-12-24-auditoria-general.md#ops-01--worktree-obsoleto-en-claude).

## Cómo añadir una nueva auditoría

1. Copia [plantilla.md](plantilla.md) a `docs/es/auditorias/YYYY-MM-DD-tema.md` (y su espejo en `docs/en/audits/`).
2. Rellena la cabecera con fecha, commit auditado, alcance, método y limitaciones.
3. Asigna IDs nuevos (no reutilices IDs de auditorías anteriores) y enlaza cada hallazgo con su evidencia.
4. Añade la fila correspondiente a la tabla de este índice y a `docs/en/audits/README.md`.
5. Actualiza los estados de hallazgos anteriores si corresponde.
6. **Nunca** incluyas secretos reales: tokens, contraseñas o claves deben aparecer redactados como `<REDACTADO>`.

## Documentación relacionada

- [Documentación en español](../README.md)
- [Guía del desarrollador](../DESARROLLADOR.md)
- [Testing](../TESTING.md)
- [Mantenimiento](../MANTENIMIENTO.md)
- [Auditoría en inglés](../../en/audits/README.md)
