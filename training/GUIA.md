# Personalizar y entrenar con ZenAI

## Desde la app

Todo lo de esta guía se puede hacer desde Entrenar, sin terminal. El orden recomendado es:

1. **Inicio:** mira qué cabe en tu equipo (GPU, memoria y tiempo estimado) antes de empezar.
2. **Datos:** genera ejemplos a partir de tus documentos y límpialos.
3. **Afinar:** entrena el modelo (SFT, DPO…) con los valores por defecto o a mano.
4. **Evaluar:** compara el resultado con el modelo base.
5. **Exportar:** fusiona, cuantiza o exporta el modelo para usarlo en Ollama o en otra herramienta.

Los entrenamientos corren en segundo plano: puedes cerrar la ventana y seguir más tarde desde la lista de trabajos.

## La verdad primero
- **Personalizar** (instrucciones + ejemplos) funciona en cualquier ordenador y es instantáneo, pero no cambia los pesos del modelo.
- **Fine-tuning real** (LoRA/QLoRA) necesita una GPU: una **NVIDIA** en casa (8 GB bastan para modelos de hasta ~8B) o **Google Colab** gratis. Un Mac Intel o un portátil sin GPU no sirven para esto.
- Para que el modelo **sepa cosas tuyas** (horarios, productos, notas) no hace falta entrenar: usa **Mi info** (`zenai yo añadir`). Entrenar sirve para el **estilo, el formato y el comportamiento**.

| Opción | Dónde | Qué hace |
|---|---|---|
| Mi info | Tu equipo | Tus documentos y datos, buscados en cada respuesta (RAG). Siempre al día, sin entrenar. |
| Personalizar | Tu equipo | Modelo `zen-…` con instrucciones, temperatura y ejemplos. Instantáneo. |
| Fine-tuning | GPU NVIDIA o Colab | Reentrena una parte del modelo (LoRA). Minutos u horas. |

## 0. Lo rápido: una receta que lo hace todo

```
zenai receta zen-py
```

También desde la app: **Entrenar › Receta › Empezar** (verás el progreso y sigue aunque cierres la ventana), o pidiéndoselo a Claude si conectas ZenAI con **Conectar con Claude Desktop** (`zenai mcp instalar`): «lanza la receta zen-py y avísame de cómo va».

Crea **ZenPy**, un experto en Python y scripts de ciberseguridad, de principio a fin y sin que tengas que aportar nada:

1. Descarga los modelos (`qwen2.5-coder:7b` como base y `qwen2.5-coder:14b` como profesor).
2. Descarga documentación abierta: módulos de Python (socket, ssl, hashlib, subprocess, argparse…), las guías OWASP de desarrollo seguro, Scapy y requests.
3. El profesor local inventa tareas reales a partir de esa documentación y escribe el script completo de cada una.
4. Se quedan solo los ejemplos cuyo código **compila** (se comprueba con Python, sin ejecutarlo) y sin repetidos.
5. **Autocrítica:** el modelo base responde, el profesor lo critica con una constitución de programador (código que funciona a la primera, sin inyecciones ni secretos, manejo de errores…) y lo corrige.
6. Entrena en tu GPU (SFT y después DPO con las correcciones) y lo deja en Ollama como `zen-py`.
7. Lo compara con el modelo base: qué responde mejor según el juez y cuánto código compila de cada uno.

Tarda horas (lo que más, generar los ejemplos): déjalo por la noche. Si lo cortas, vuelve a lanzar el mismo comando y sigue donde lo dejó. Opciones: `--rapido` (profesor de 7B y menos ejemplos, para probar), `--pensar` (aprende a razonar con autocrítica), `--sin-entrenar` (solo prepara los datos, por ejemplo para entrenar en Colab), `--fuentes <carpeta>` (tus documentos en lugar de los descargados). Todo queda en `~/.zenai/recetas/zen-py/`.

Requisitos para entrenar: una GPU NVIDIA con los drivers al día. **No hay que instalar nada más**: la primera vez ZenAI descarga solo un Python aislado con PyTorch (con el CUDA adecuado) y Unsloth en `~/.zenai/py` (unos 5 GB, con [uv](https://docs.astral.sh/uv/)); `zenai entorno` dice cómo está y `zenai entorno borrar` lo quita. Sin GPU NVIDIA, la receta deja los datos listos para el cuaderno de Colab.

El modelo entrenado se fusiona y se importa en Ollama, que lo cuantiza (`q4_K_M`): no hace falta compilar llama.cpp ni tener compiladores.

## 1. Personalizar (sin entrenar)
Prepara un JSONL (mira `ejemplo.jsonl`). Valen varios formatos: `{"user","assistant"}`, `{"messages":[…]}`, ShareGPT y Alpaca.

```
zenai entrenar                      # asistente paso a paso
zenai entrenar --datos ejemplo.jsonl --base qwen2.5:3b --nombre zen-tienda
zenai -m zen-tienda
```

10-30 ejemplos buenos y variados valen más que 200 flojos. Si el modelo no sabe algo, que el ejemplo diga que no lo sabe en lugar de inventarlo.

## 2. Preparar los datos

```
zenai datos validar datos.jsonl         # errores, repetidos, ejemplos demasiado largos, prompts de sistema distintos
zenai datos convertir otro.json --salida datos.jsonl --sistema "Eres el asistente de mi tienda."
zenai datos dividir datos.jsonl         # datos.train.jsonl (90 %) y datos.val.jsonl (10 %), sin repetidos
```

### Desde tus documentos (también muy largos)
Un modelo **profesor local**, cuanto más grande mejor (`qwen2.5:14b`, `qwen2.5:32b` si te cabe), lee tus documentos por fragmentos y escribe preguntas y respuestas basadas en ellos:

```
zenai datos generar ~/manuales --profesor qwen2.5:14b --n 5 --salida datos.jsonl --sistema "Eres el asistente de mi tienda."
```

Un libro de 400 páginas se trocea solo en cientos de fragmentos (`--trozo 1500` tokens por fragmento). Si lo cortas con Ctrl+C, lo generado se conserva y al repetir no se duplican preguntas. **Revisa** el resultado: el profesor también se equivoca.

Para que el modelo absorba el **estilo y el vocabulario** de documentos largos (un manual técnico, tus textos), usa el modo texto:

```
zenai datos texto ~/libros --salida corpus.jsonl
python entrenar_local.py --modo texto --datos corpus.jsonl --base qwen2.5:3b --nombre zen-manual --largo 4096
```

Después conviene un SFT normal encima (`--desde-lora salida/zen-manual/lora`) para que siga conversando bien.

## 3. Constitución, pensamiento crítico y autocrítica
Es el método publicado por Anthropic (*Constitutional AI*, Bai et al., 2022), con modelos locales:

1. Tu modelo responde a una lista de preguntas.
2. Un revisor (el mismo modelo u otro más grande) critica cada respuesta según 2 principios de la constitución.
3. El revisor reescribe la respuesta corregida.
4. Se entrena con las respuestas corregidas (**SFT**) y con los pares «corregida mejor que original» (**DPO**).

```
zenai datos constitucion preguntas.txt -m zen-tienda --revisor qwen2.5:14b --salida cons --pensar
python entrenar_local.py --datos cons.sft.jsonl --base qwen2.5:3b --nombre zen-tienda --sistema "…"
python entrenar_local.py --modo dpo --datos cons.dpo.jsonl --desde-lora salida/zen-tienda/lora --base qwen2.5:3b --nombre zen-tienda-v2 --sistema "…"
```

- **`training/constitucion.md`** tiene los principios (utilidad, honestidad, pensamiento crítico, autocrítica, trato humano, seguridad). Escribe la tuya y pásala con `--constitucion mia.md`.
- **`--pensar`** enseña al modelo a razonar antes de responder: borrador y autocrítica dentro de `<think>…</think>` y después la respuesta corregida. La app muestra ese razonamiento plegado.
- **Preguntas:** una por línea. Mezcla de todo: fáciles, con trampa (supuestos falsos), de opinión, temas delicados, cálculos. Con 200-500 se nota.
- **Lo que de verdad funciona:** la autocrítica de un modelo pequeño "a ciegas" ayuda poco. Ayuda mucho más un **revisor más grande** que el alumno, y responder **con pruebas delante** (Mi info, internet). Para eso, al usar el modelo, está el **modo crítico** (`zenai --critico`, `/critico on`).

## 4. Entrenar

### En tu GPU NVIDIA (recomendado)
```
pip install unsloth
zenai entrenar script                   # crea entrenar_local.py
python entrenar_local.py --datos datos.train.jsonl --val datos.val.jsonl --base qwen2.5:3b --nombre zen-tienda --sistema "Eres el asistente de mi tienda."
```

Qué hace por ti:
- **QLoRA en 4 bits** y *gradient checkpointing*: un 8B cabe en 8 GB, y `--largo 4096`/`8192` permite ejemplos largos (gasta más VRAM; si falla, baja `--lote 1`).
- **Épocas en vez de pasos fijos** (2 por defecto), validación por época y **aprende solo de las respuestas** del asistente.
- **Exporta el modelo fusionado y cuantizado** (`--cuant q4_k_m`, por defecto): sin adaptador que aplicar, responde igual de rápido que el modelo base. `q8_0` es más fiel y el doble de grande.
- **Lo crea en Ollama** con el mismo prompt de sistema (`SYSTEM`) que usaste al entrenar.

Bases admitidas: `llama3.2:1b`, `llama3.2:3b`, `llama3.1:8b`, `qwen2.5:0.5b` a `qwen2.5:7b`, `qwen2.5-coder:7b` (Qwen suele ir mejor en español).

### En Google Colab (gratis, sin GPU propia)
1. <https://colab.research.google.com> › **Archivo › Subir cuaderno** › `ZenAI_finetune.ipynb`.
2. **Entorno de ejecución › Cambiar tipo de entorno › GPU T4**.
3. Toca solo la celda **Configuración** (base, prompt de sistema, épocas) y ejecuta todo en orden.
4. Se descargan el **modelo completo** (`.gguf` cuantizado, lo más rápido) y el **adaptador LoRA** (`zenai-lora.gguf`, pequeño).

## 5. Importar y medir

```
# modelo completo: Modelfile con  FROM ./modelo.gguf  y  SYSTEM """tu prompt"""
ollama create zen-tienda -f Modelfile
# o solo el LoRA, sobre el MISMO modelo base y con el MISMO prompt de sistema:
zenai lora zenai-lora.gguf --base qwen2.5:3b --nombre zen-tienda --sistema "Eres el asistente de mi tienda."

zenai datos evaluar datos.val.jsonl -m zen-tienda --contra qwen2.5:3b --juez qwen2.5:14b
```

`evaluar` mide el parecido con las respuestas de referencia y, con `--juez`, qué modelo responde mejor (alterna el orden para que el juez no favorezca siempre al primero). Si tu modelo no gana al base, faltan datos o sobran épocas.

## 6. Quitar la censura sin romper el modelo

Lo más fácil es **no hacerlo tú**: el catálogo de ZenAI tiene más de 50 modelos ya preparados (abliterated, Dolphin, Hermes…); en la app o con `zenai --catalogo --sin-censura`.

Para hacérselo tú a un modelo concreto:

```
pip install torch transformers accelerate datasets
zenai entrenar script censura           # crea quitar_censura.py
python quitar_censura.py --modelo Qwen/Qwen2.5-3B-Instruct --nombre zen-qwen-libre
```

Es *abliteration* (Arditi et al., 2024): calcula la «dirección de rechazo» dentro del modelo y la borra de los pesos. Para no estropearlo:
- **Biproyección:** no borra la parte de esa dirección que también usan las peticiones normales.
- **Conserva la norma** de los pesos (`--sin-conservar-norma` para el método clásico, más agresivo).
- **Intensidad por capa:** fuerte en una capa y suave alrededor, en vez de igual en todas.
- **Búsqueda automática** (`--pruebas 40`): prueba combinaciones y mide en cada una cuánto rechaza y cuánto cambia en peticiones normales (KL). Se queda con la que menos rechaza sin pasar de `--kl-max` (0,3 por defecto; 0,1 si quieres máxima fidelidad).

Al final te dice «rechaza 94 % → 3 %, KL 0,12», guarda un informe, prueba una pregunta normal y lo importa en Ollama cuantizado. Para pulir la calidad, haz encima un fine-tuning corto con datos normales (`entrenar_local.py --base salida/<nombre>/hf`).

Límites: con 8 GB de VRAM, modelos de hasta ~4B (los de 7-8B necesitan ~16 GB, o `--dispositivo cpu` con 32 GB de RAM y paciencia). El modelo deja de negarse, pero no sabe más de lo que sabía: lo que no sabe lo puede inventar con más seguridad. Las peticiones de rechazo salen de un conjunto público de la comunidad; puedes usar las tuyas con `--rechazo archivo.txt` (y `--normales`).

## 7. Con Claude Code o Codex
Conecta ZenAI como servidor MCP (`claude mcp add zenai --scope user -- zenai mcp`) y pídele al agente, por ejemplo: «valida mis datos, genera 200 ejemplos de ~/manuales con qwen2.5:14b, divídelos, dame el comando para entrenar y luego evalúa el resultado contra el modelo base». El agente orquesta; las respuestas que el modelo aprende las escriben tus modelos locales o tú.

## Problemas típicos
- **«Error al importar»:** el modelo base no coincide con el del entrenamiento. Exporta el modelo completo.
- **Sin VRAM (CUDA out of memory):** `--lote 1`, baja `--largo` o usa una base más pequeña.
- **Repite o inventa:** más ejemplos, más variados, menos épocas (`--epocas 1`), y revisa los datos con `zenai datos validar`.
- **Habla raro o mezcla idiomas:** el prompt de sistema del uso no es el del entrenamiento; impórtalo con `--sistema`.
- **Colab se queda sin GPU:** espera un rato; el plan gratis tiene cupo.
