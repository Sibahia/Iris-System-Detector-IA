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
5. Esperar la barra de progreso (subida, cola y procesamiento)
6. Ver resultados: personas, armas, objetos, nivel de riesgo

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
- Cada tarjeta de repositorio es un enlace completo y accesible con foco visible.

---

## Botones y estados de carga

- Todos los botones comparten estilo y geometría: acción principal naranja, acciones secundarias con borde, acciones compactas de icono y acciones destructivas en rojo; en móvil mantienen un área táctil mínima.
- Al iniciar un análisis o una conexión, el botón muestra un indicador de carga y queda deshabilitado para evitar envíos dobles; se restaura al terminar, tanto si hay éxito como error.
- En Historial, las acciones de cada fila son botones de icono: Ver JSON (icono en lugar de `{ }`), Ver clases y Eliminar; “Cerrar” y “Filtrar” son acciones secundarias.
- En el detalle de clases de Historial, el selector Agrupado/Individual indica la vista activa y se anuncia como grupo accesible.
- **Copiar JSON** y **Copiar todo** quedan deshabilitados mientras se carga el contenido o si hay error; al copiar muestran “Copiado” brevemente y lo anuncian a lectores de pantalla. Si el portapapeles no está disponible o falla, muestran “No se pudo copiar al portapapeles.” de forma visible y accesible, sin bloquear la página, y el botón vuelve a quedar disponible.
- En Live clásico, al iniciar el monitoreo el foco pasa al botón **Detener**; al detenerlo vuelve a **Iniciar**, y si el inicio falla regresa a **Iniciar**; la interfaz no mueve el foco si la acción no se lanzó desde el botón.
- En Historial y Logs del sistema, el mensaje de estado vacío se muestra fuera de la tabla con scroll horizontal y es legible en móvil (390 px) sin desbordamiento; cuando hay datos o error se conserva la tabla. En Logs del sistema, el estado vacío permanece estable durante la actualización automática (no parpadea al refrescar).
- Con teclado, el elemento enfocado muestra un anillo naranja visible; las zonas de carga (dropzone) permiten seleccionar el archivo con clic o arrastrarlo.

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
