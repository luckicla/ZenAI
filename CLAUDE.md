# ZenAI: mapa para agentes

ZenAI es una app de escritorio (Electron 31, Node 20) y un comando de terminal (`zenai`, Node ≥ 18, **un solo archivo y sin dependencias**) para usar modelos de IA en local con **Ollama**. Todo en **español**: interfaz, mensajes, comentarios y commits.

## Dónde está cada cosa

| Ruta | Qué es |
|---|---|
| `app/main.js` | Proceso principal: arranca y vigila Ollama, IPC (`H = { 'nombre': handler }`), streaming de chat (`runStream`), descargas, importar LoRA, exportar/importar modelos, carpetas (`fs:op`), recetas, Claude Code (`claude:stream`), actualizaciones. |
| `app/preload.js` | Puente seguro: `window.api.call(nombre, …args)` y `window.api.on(canal, cb)`. Solo se pueden llamar los nombres de `H`. |
| `app/index.html` + `app/app.js` | Interfaz: chat (`send()`, bucle de herramientas `runCall`, `MAX_TURNS`), Modelos, Entrenar, Ajustes, paleta de comandos. |
| `app/ui.js` | `ZUI`: toasts, menús, `sheet()` (hojas modales), `confirmAt()`, iconos (`<symbol id="i-…">` en index.html). |
| `app/zweb.js` | Internet en el chat: herramientas `buscar_web`/`leer_web`, modo RAG, tarjetas de herramientas y fuentes. |
| `app/zcarpetas.js` + `app/carpetas.js` | Carpetas conectadas: herramientas de archivos para el modelo (interfaz) y lógica con comprobación de rutas (sin Electron). |
| `app/opencode.js` + `app/zopencode.js` | OpenCode (opencode.ai): detección, instalación, configuración para Ollama con el MCP de zenai, `opencode run --format json` → formato del chat (sin Electron); chip `#oc-chip` y Ajustes › Agentes. |
| `app/strata.js` + `app/zstrata.js` | Strata (`strata-mcp`): memoria entre sesiones para Claude Code y OpenCode por MCP. Detección sin ejecutarlo, instalación con npm, servidor con el Node del sistema y sin clave de Gemini (sin Electron); Ajustes › Agentes › Memoria entre sesiones. Apagado por defecto. |
| `app/equipo.js` | Qué hay en este equipo: detecta GPU, VRAM y RAM, y estima los tokens por segundo de cada modelo (el generado está limitado por el ancho de banda de la memoria). |
| `app/zentrena.js` | Entrenar: pestañas (`ZT.seccion`), formularios (`ZT.form`), lanzamiento y lista de trabajos en segundo plano (`ZT.lanzar`, `ZT.trabajos`). Se expone como `ZT`. |
| `app/zt-planificar.js` (+ `zt-planificar-calc.js`) | Entrenar › Inicio: qué cabe en tu equipo, por dónde empezar y trabajos recientes. |
| `app/zt-datos.js` (+ `zt-datos.css`) | Entrenar › Datos: generar, sintetizar, limpiar, convertir, mezclar, traducir y estadísticas. |
| `app/zt-afinar.js` (+ `zt-afinar-calc.js`, `zt-afinar.css`) | Entrenar › Afinar: SFT, texto, DPO, ORPO y KTO con las opciones a mano. |
| `app/zt-limites.js` | Entrenar › Quitar límites: medir rechazos, abliteration, desbloqueo por DPO y modelo con solo instrucciones. |
| `app/zt-evaluar.js` (+ `zt-evaluar.css`) | Entrenar › Evaluar: comparar con juez, pruebas automáticas, velocidad y perplejidad. |
| `app/zt-regresion.js` (+ `zt-regresion.css`) | Entrenar › Regresión: modelos lineales para investigar señales de inversión, backtest y cartera simulada. No es asesoramiento financiero. |
| `app/zt-fusionar.js` (+ `zt-fusionar.css`) | Entrenar › Exportar: fusionar (mergekit), cuantizar, LoRA → modelo, GGUF y Hugging Face. |
| `app/zpreguntas.js` | Herramienta `preguntar_usuario`: tarjeta con opciones dentro del mensaje. |
| `app/zskills.js`, `app/skills.js`, `app/plugins.js`, `app/plugin-host.html` | Tienda de skills (prompts) y plugins (herramientas en un iframe aislado). |
| `app/web.js`, `app/memoria.js`, `app/errores.js`, `app/rendimiento.js` | Lógica compartida con la CLI (ver «Bloques sync»). |
| `app/miinfo.js`, `app/datasets.js` | Mi info (RAG personal) y datasets/constitución/evaluación; también compartidos con la CLI. |
| `app/theme.js`, `app/theme.css`, `app/app.css`, `app/ui.css` | Temas (Normal, Pixel, Ciberseguridad), tipografías incluidas (`assets/fonts`, OFL) y estilos. |
| `cli/zenai.js` | La CLI entera: chat, modelos, `yo`, `datos`, `bd` (SQLite), `receta`, `entorno`, `mcp` (servidor MCP por stdio), `lora`, `entrenar`. Los trabajos largos se registran con `registrarTrabajo(tipo, def)` y corren en segundo plano con `trabajo-fondo`, `trabajo-estado`, `trabajo-lista` y `trabajo-parar`; cada uno guarda sus archivos en `~/.zenai/trabajos/<id>/`. Las herramientas MCP de cada sección se añaden con `registrarMCP`. Las recetas propias van en `~/.zenai/recetas/<id>/receta.json`. |
| `training/` | `entrenar_local.py` (Unsloth: SFT/texto/DPO), `quitar_censura.py` (abliteration), cuaderno de Colab, `constitucion.md`, `GUIA.md`. |
| `skills/`, `plugins/` | Catálogos de la tienda (`index.json` + un JSON por skill; iconos de línea en `skills/iconos`, `id="zen-linea"`). |
| `catalog/modelos.json` | Catálogo de modelos de la app y la web. |
| `docs/` | Web (GitHub Pages): `index.html`, `js/site.js`, `css/site.css`, `data/*.json`, `img/iconos`. |
| `install/` | Instaladores (Mac `.command`, Windows `.bat`/`.ps1`, Linux `.sh`). Copian solo `cli/zenai.js`. |

## Reglas que no hay que romper

- **Bloques sync.** El código entre `// <<sync:NOMBRE` y `// sync:NOMBRE>>` de `app/{memoria,web,skills,errores,rendimiento,miinfo,datasets}.js` está copiado tal cual en `cli/zenai.js`. Edita el de `app/` y ejecuta `node app/test/sync-cli.js`.
- **La CLI es un único archivo sin dependencias.** Nada de `require` de paquetes de npm; solo módulos de Node.
- **Empaquetado.** Todo archivo que cargue `index.html` o que `require` `main.js` debe estar en `app/package.json → build.files` (hay una prueba que lo comprueba).
- **Seguridad.** El renderer no tiene red ni Node: todo pasa por `H` en main.js. Los modelos solo tocan archivos dentro de las carpetas conectadas (`carpetas.js` → `resolverRuta`), los cambios piden permiso, editar guarda copia en `~/.zenai/copias` y borrar va a la papelera.
- **Entrenamiento.** Las respuestas con las que aprende un modelo las generan modelos locales o el usuario, nunca Claude ni modelos de OpenAI (términos de uso).
- **Estilo.** Español natural y llano, sin aspecto de «hecho con IA»; iconos de línea, sin emojis en la interfaz.

## Probar

```bash
node app/test/backend.test.js      # lógica de la app (web, skills, plugins, memoria…)
node app/test/herramientas.test.js # Mi info, datasets, bd, recetas, carpetas, MCP (Ollama simulado)
node app/test/rendimiento.test.js
node app/test/opencode.test.js     # OpenCode: configuración, eventos JSON, binario falso
node app/test/strata.test.js       # Strata: detección, configuración MCP, servidor falso de punta a punta
for t in app/test/zt-*.test.js app/test/opencode.test.js; do node $t; done
node app/test/sync-cli.js          # copia los bloques sync a la CLI
```

## Publicar

Cada push a `main` (salvo cambios solo en `docs/`, `notas/` o `.md`) crea una release `v1.x.y` (`.github/workflows/release.yml`) y la app se actualiza sola. `docs/` se despliega con `web.yml`. Trabaja en una rama y abre una PR.

## Datos del usuario

`~/.zenai/`: `config.json`, `yo/` (Mi info), `bd/` (SQLite), `recetas/`, `py/` (Python con Unsloth), `carpetas.json`, `copias/`, `claude-mcp.json`, `opencode.json` (configuración de OpenCode que genera ZenAI; la del usuario no se toca), `opencode-ajustes.json`, `strata.json` (si Strata está activada; sus datos van en `~/.strata/`), `trabajos/` (un directorio por trabajo en segundo plano), `regresion/` (precios descargados y datos de Regresión).
