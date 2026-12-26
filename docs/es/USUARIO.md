# Manual de Usuario - Iris System Detector

## Acceso

- **Local:** `http://localhost:8000`
- **Produccion:** `https://iris-detector.duckdns.org`

---

## Interfaces

### Landing Page (`/`)

Pagina principal con acceso rapido a todas las funcionalidades.

### Analisis de Video (`/video-analysis`)

1. Arrastrar o seleccionar un video (.mp4, .avi, .mov, .mkv, .webm)
2. Seleccionar modelo (opcional); **Ver detalles del modelo** muestra para qué sirve, qué detecta, alertas y recomendación
3. Ajustar umbral de confianza y de multitud (opcional)
4. Hacer clic en **Iniciar análisis**
5. Esperar progreso (barra de progreso)
6. Ver resultados: nivel de riesgo, clases detectadas, anomalias

### Analisis de Imagen (`/image-analysis`)

1. Arrastrar o seleccionar una imagen (.jpg, .png, .gif, .bmp, .webp)
2. Seleccionar modelo (opcional); **Ver detalles del modelo** abre su ficha
3. Ajustar umbral de confianza (opcional)
4. Hacer clic en **Iniciar análisis**
5. Ver resultados inmediatos: personas, armas, objetos, nivel de riesgo

### Monitoreo en Tiempo Real (`/stream-analysis`) y vista clasica (`/live`)

1. Seleccionar fuente (webcam o URL RTSP/HTTP)
2. Seleccionar modelo y revisar su ficha con **Ver detalles del modelo**
3. Ajustar confianza y umbral de multitud
4. Hacer clic en **Iniciar monitoreo**
5. Ver la señal con las detecciones y metricas en directo
6. Hacer clic en **Detener monitoreo** para guardar el resumen

`/stream-analysis` es la vista actual de monitoreo en tiempo real; `/live` se mantiene como vista clasica equivalente.

### Historial (`/logs`)

- Ver todos los registros (video, imagen, stream)
- Filtrar por nombre, tipo de registro, o nivel de riesgo
- Buscar por texto
- Ver detalle de cada registro en un dialogo nativo (JSON o lista de clases)
- Eliminar registros

### Logs del Sistema (`/terminal-logs`)

- Visor estilo terminal con actualizacion automatica
- Filtrar por nivel (DEBUG, INFO, WARNING, ERROR)
- Paginacion (50 por pagina)

### Contribuidores (`/contributors`)

- Origen del fork, repositorios original y actual, y licencia Apache 2.0

---

## Niveles de Riesgo

| Nivel | Significado | Color |
|-------|-------------|-------|
| `normal` | Sin anomalias | Verde |
| `bajo` | Actividad menor | Azul |
| `medio` | Actividad sospechosa | Amarillo |
| `alto` | Amenaza confirmada | Rojo |

---

## Modelos Disponibles

| Modelo | Uso ideal |
|--------|-----------|
| `best.pt` | General (armas + personas) |
| `gun_detector.pt` | Solo armas (fuego y blancas), sin identificar personas |
| `gun.pt` | Armas de fuego con contexto de persona |
| `suspicious.pt` | Comportamientos sospechosos (asalto, pelea, secuestro, terrorismo, robo) |

La ficha de cada modelo (boton **Ver detalles del modelo** en Imagen, Video y Stream) muestra el resumen, las clases que detecta, las alertas con su nivel de riesgo y una recomendacion de uso. Los modelos nuevos descubiertos en caliente generan su ficha automaticamente.

---

## Tipos de Anomalia

| Tipo | Descripcion | Riesgo |
|------|-------------|--------|
| ARMA_DETECTADA | Se detecto un arma | alto |
| PERSONA_ARMADA | Persona con arma | alto |
| AGLOMERACION_DE_PERSONAS | Muchas personas juntas | medio |
| ALTERCADO_POTENCIAL | Posible altercado | alto |
| AUTORIDAD_DETECTADA | Presencia policial | bajo |
| PRESO_DETECTADO | Persona identificada como prisionero | medio |
| ASALTO | Acto de asalto | alto |
| PELEA | Pelea en curso | alto |
| SECUESTRO | Situacion de secuestro | alto |
| TERRORISMO | Actividad terrorista | alto |
| ROBO | Acto de robo | alto |

---

## Formatos Soportados

| Tipo | Formatos |
|------|----------|
| Video | .mp4, .avi, .mov, .mkv |
| Imagen | .jpg, .jpeg, .png, .gif, .bmp, .webp |
| Stream | Camara web (index 0, 1, ...) o URL RTSP |

---

## Limites

- Tamano maximo de upload: 300 MB (configurable via `MAX_FILE_SIZE_MB`)
- Analisis de video: maximo 2 simultaneos
- Analisis de imagen: maximo 1 simultaneo
- Streams en vivo: maximo 2 simultaneos

---

## Troubleshooting

| Problema | Solucion |
|----------|----------|
| No carga la pagina | Verificar que el servicio esta corriendo (`docker compose ps`) |
| Upload falla | Verificar tamano del archivo (< 300 MB) |
| Video no analiza | Verificar formato (.mp4, .avi, .mov, .mkv) |
| Modelo no aparece | Verificar que exista `models/<nombre>_openvino_model/` válido o que el exportador haya convertido el `.pt`; revisar `/models` y `/health` (estado `pending`/`invalid`) |
| Lento en CPU | Usar modelo `n` (nano) en vez de `s` o `m` |
