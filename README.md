# ZenAI

**Tu IA. En tu ordenador. Sin nube.**

ZenAI es una IA local y privada para Mac y Windows 10/11, pensada también para Macs Intel antiguos. Funciona sobre [Ollama](https://ollama.com) y tiene tres partes:

- **App de escritorio**: chat con transparencias y temas (zen, sakura, bosque, noche, papel).
- **Comando `zenai`**: el mismo chat desde la terminal, y la posibilidad de conectarse a otro equipo.
- **Entrenar**: crea modelos personalizados (`zen-…`), importa adaptadores LoRA o haz fine-tuning gratis en Google Colab.

Viene con el **modo Ahorro** activado para que no se te funda la batería.

🌐 Web: https://luckicla.github.io/ZenAI

## Instalar

### Mac

1. Descarga **ZenAI-Instalador-Mac.zip** desde [Releases](https://github.com/luckicla/ZenAI/releases).
2. Descomprímelo y haz clic derecho en **Instalar ZenAI.command** › **Abrir**.
3. Instala el motor, baja un modelo pequeño y deja listo el comando `zenai`.

También puedes bajar solo la app (`.dmg`). Si macOS dice que está dañada, ejecuta:

```bash
xattr -cr /Applications/ZenAI.app
```

### Windows 10/11 (x64)

1. Descarga **ZenAI-Instalador-Windows.zip** desde [Releases](https://github.com/luckicla/ZenAI/releases) y descomprímelo.
2. Doble clic en **Instalar ZenAI (Windows).bat**. Si SmartScreen avisa: **Más información › Ejecutar de todas formas** (no está firmado).
3. Instala el motor (Ollama), baja un modelo pequeño y deja listo el comando `zenai` (abre una terminal nueva).

También puedes bajar solo la app (`ZenAI-<versión>-win-x64.exe`). Para apagar el motor: **Apagar ZenAI (Windows).bat**.

## Terminal

```bash
zenai                      # chat
zenai "pregunta"           # respuesta rápida
zenai modelos              # modelos instalados
zenai bajar qwen2.5:7b     # descargar un modelo
zenai entrenar             # crear un modelo personalizado
zenai --host http://IP:11434   # usar la IA de otro equipo
zenai --yo | --critico | --web # tu información, modo crítico, internet
```

Puedes ver todos los comandos con `zenai ayuda`.

## Trabajar con tus archivos

Pulsa **Carpetas** junto al campo de escribir y conecta la carpeta de un proyecto: el modelo puede listarla, leer, buscar, crear y editar archivos, moverlos o mandarlos a la papelera. Solo ve las carpetas que conectas; leer no pide permiso, cualquier cambio sí (o «Permitir todo en este chat»), y antes de editar guarda una copia en `~/.zenai/copias`. Necesita un modelo con herramientas (qwen2.5, qwen2.5-coder, llama3.1…).

Los modelos también pueden **preguntarte** con opciones cuando les falta un dato, y **Modelos › Exportar / Importar modelo…** guarda cualquier modelo en una carpeta (GGUF + Modelfile) o trae uno que no está en la tienda (un `.gguf` suelto o una carpeta exportada).

## Mi info: la IA te conoce (en local)

Tus documentos, notas y datos en una base de conocimiento privada. Se indexan con un modelo de embeddings de Ollama (`bge-m3` por defecto, multilingüe) y nunca salen de tu ordenador.

```bash
zenai bajar bge-m3
zenai yo añadir ~/Documentos/notas        # carpetas o archivos de texto (md, txt, csv, json, código)
zenai yo recuerda "Mi tienda abre de 10 a 14 y de 17 a 21"
zenai yo buscar "horario de la tienda"
zenai --yo "¿a qué hora abro el sábado?"  # responde con tu información ([M1], [M2]…)
```

En el chat: `/yo on`, `/recuerda <texto>`.

## Entrenar tus modelos

| Paso | Comando |
|---|---|
| **Todo de una vez:** un experto en Python y ciberseguridad (datos, autocrítica, entrenamiento y evaluación) | `zenai receta zen-py` |
| Revisar datos (cualquier formato: user/assistant, messages, ShareGPT, Alpaca) | `zenai datos validar datos.jsonl` |
| Crear datos desde documentos, también muy largos, con un modelo **profesor local** | `zenai datos generar ~/manuales --profesor qwen2.5:14b --salida datos.jsonl` |
| Documentos largos → texto para aprender estilo y vocabulario | `zenai datos texto ~/libros --salida corpus.jsonl` |
| Constitución: responder → autocrítica → corregir (SFT + DPO) | `zenai datos constitucion preguntas.txt -m zen-mio --revisor qwen2.5:14b --pensar` |
| Separar entrenamiento / validación | `zenai datos dividir datos.jsonl` |
| Entrenar en tu GPU NVIDIA (o en Colab gratis) | `zenai entrenar script` → `python entrenar_local.py …` |
| Quitar la censura a un modelo sin romperlo (abliteration con búsqueda automática) | `zenai entrenar script censura` → `python quitar_censura.py --modelo Qwen/Qwen2.5-3B-Instruct` |
| ¿Ha mejorado? Comparar con el modelo base, con un juez local | `zenai datos evaluar datos.val.jsonl -m zen-mio --contra qwen2.5:3b --juez qwen2.5:14b` |

El script exporta el modelo **fusionado y cuantizado** (`q4_k_m`): responde tan rápido como el modelo base. La constitución está en [`training/constitucion.md`](training/constitucion.md) y puedes escribir la tuya. Guía completa: [`training/GUIA.md`](training/GUIA.md).

### Las pestañas de Entrenar (app)

- **Inicio:** qué puedes entrenar con tu equipo, por dónde empezar y trabajos recientes.
- **Recetas:** recetas como `zen-py`, y las tuyas propias en `~/.zenai/recetas/<id>/receta.json`.
- **Datos:** generar datos con un profesor local, sintéticos, limpiar, convertir, mezclar, traducir y estadísticas.
- **Afinar:** SFT, texto, DPO, ORPO y KTO, con todas las opciones a mano.
- **Quitar límites:** abliteration, desbloqueo por DPO, modelo con solo instrucciones y medir rechazos.
- **Evaluar:** comparar con un juez local, pruebas automáticas, velocidad y perplejidad.
- **Regresión:** investigar señales de inversión con backtest y cartera simulada. No es asesoramiento financiero.
- **Exportar:** fusionar con mergekit, cuantizar, LoRA a modelo, GGUF y Hugging Face.

**Modo crítico** (`zenai --critico "…"` o `/critico on`): el modelo escribe un borrador, lo revisa con pensamiento crítico (contrastándolo con Mi info o internet si están activos) y te da la versión corregida.

## Bases de datos

```bash
zenai bd crear tienda "productos, clientes, ventas y stock" --ejemplos
zenai bd importar tienda clientes.csv
zenai bd preguntar tienda "¿qué producto vendí más en noviembre?"
zenai bd sql tienda "SELECT * FROM productos WHERE stock < 5"
```

SQLite en `~/.zenai/bd/`. Al preguntar en español, la consulta se abre en solo lectura: el modelo no puede borrar nada. Necesita Node 22.13+ (o el programa `sqlite3`).

## Claude Code, OpenCode, Codex y otros agentes (MCP)

**Desde la app:** si tienes Claude Code instalado, aparece el botón **Claude** junto a Internet: ese chat habla con Claude Code (con tu cuenta de Claude) y Claude ve tu ZenAI por MCP —modelos locales, Mi info, bases de datos, recetas— y trabaja en las carpetas que tengas conectadas. Las respuestas llegan en directo y la conversación se mantiene. OpenCode funciona igual en lo básico: si lo tienes instalado, ZenAI lo configura para usar tus modelos de Ollama y el MCP de zenai, y tiene su propio chip en la app (Ajustes › Agentes). La configuración que genera ZenAI está en `~/.zenai/opencode.json`; la tuya no se toca.

**Memoria entre sesiones (opcional):** en Ajustes › Agentes puedes instalar y activar [Strata](https://github.com/kytheros/strata). Con ella, Claude Code y OpenCode guardan decisiones, errores resueltos y lo que les cuentas, y lo recuerdan en sesiones nuevas. Se guarda en `~/.strata/`, en tu equipo, y ZenAI la arranca sin clave de Gemini, así que nada sale a internet. Necesita Node.js 20 o más nuevo.

Al conectarse, un agente llama primero a `zenai_contexto` (o lee el recurso `zenai://contexto`) y en un vistazo sabe qué hay en tu ZenAI. Para trabajar en el código de ZenAI, `CLAUDE.md` le da el mapa del proyecto.

`zenai mcp` es un servidor MCP: tu agente puede usar tus modelos locales, buscar en Mi info, consultar tus bases de datos y preparar, generar y evaluar datos de entrenamiento.

```bash
zenai mcp instalar                                 # Claude Desktop (o el botón «Conectar con Claude Desktop» en Entrenar)
claude mcp add zenai --scope user -- zenai mcp      # Claude Code
codex mcp add zenai -- zenai mcp                    # Codex
```

O en `~/.codex/config.toml`:

```toml
[mcp_servers.zenai]
command = "zenai"
args = ["mcp"]
```

Las respuestas que tu modelo aprende las generan **modelos locales** (profesor, constitución) o tú: los agentes orquestan, revisan y evalúan. Usar las respuestas de Claude o de modelos de OpenAI para entrenar otros modelos va contra sus condiciones de uso.

## Estructura

| Carpeta | Qué hay |
|---|---|
| `app/` | App de escritorio (Electron) |
| `cli/` | Comando `zenai` (Node, sin dependencias) |
| `training/` | Guía, constitución, script de entrenamiento local y cuaderno de Colab |
| `install/` | Instaladores de un clic para Mac y Windows |
| `docs/` | Web (GitHub Pages) |

## Publicar una versión

```bash
git tag v1.0.0 && git push origin v1.0.0
```

GitHub Actions compila la app para Mac (Intel y Apple Silicon) y Windows, y lo sube todo a Releases.

## Licencia

MIT © 2026 Lluc Puga ([luckicla](https://github.com/luckicla))
