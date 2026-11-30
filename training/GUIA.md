# Personalizar y entrenar con ZenAI

## La verdad primero
Un Mac Intel (p. ej. MacBook Pro 2017, sin GPU potente) **no puede hacer fine-tuning real**: es demasiado lento y no hay memoria de GPU. Lo que sí puedes hacer en tu Mac es **personalizar** un modelo (instrucciones + ejemplos). El fine-tuning real se hace gratis en Google Colab y luego importas el resultado.

| Opción | Dónde | Qué hace |
|---|---|---|
| Personalizar | Tu Mac (app o CLI) | Crea un modelo `zen-…` con instrucciones, temperatura y ejemplos. No cambia los pesos. Instantáneo. |
| Fine-tuning (LoRA) | Google Colab (GPU T4 gratis) | Re-entrena de verdad una parte del modelo. Tarda minutos. |

## 1. Personalizar (sin entrenar)
Prepara un JSONL, una línea por ejemplo (mira `ejemplo.jsonl`):

```
{"user":"pregunta","assistant":"respuesta ideal"}
```

Con la app: pestaña de entrenar, «Crear modelo personalizado».
Con la terminal:

```
zenai entrenar                      # asistente paso a paso
zenai entrenar --datos ejemplo.jsonl --base llama3.2:3b --nombre zen-tienda
zenai -m zen-tienda                 # a chatear
```

Consejos: 10-30 ejemplos buenos y variados valen más que 200 flojos. Escribe respuestas con el tono que quieres. Si no sabes algo, que el ejemplo diga que no lo sabe en lugar de inventarlo.

## 2. Fine-tuning real en Colab (gratis)
1. Entra en <https://colab.research.google.com> y elige **Archivo > Subir cuaderno** con `ZenAI_finetune.ipynb`.
2. **Entorno de ejecución > Cambiar tipo de entorno > GPU T4**.
3. Ejecuta la primera celda (instala Unsloth, un par de minutos).
4. En la celda de datos, sube tu `.jsonl` (mismo formato). Hacen falta bastantes más ejemplos que para personalizar: 100 o más.
5. Ejecuta el entrenamiento (unos minutos con un modelo 3B).
6. Ejecuta la exportación: genera el adaptador LoRA en GGUF (`zenai-lora.gguf`) y, opcional, el modelo completo `q4_k_m`. Se descargan al terminar.
7. Si Colab no descarga solo, mira el panel de archivos de la izquierda y descarga desde ahí.

## 3. Importar el LoRA en tu Mac
El adaptador solo funciona sobre **el mismo modelo base** con el que se entrenó. El cuaderno usa Llama 3.2 3B Instruct, que equivale a `llama3.2:3b` en Ollama.

```
zenai bajar llama3.2:3b
zenai lora zenai-lora.gguf --base llama3.2:3b --nombre zen-lora
zenai -m zen-lora
```

Si prefieres el modelo completo (`.gguf` q4_k_m), crea un archivo `Modelfile` con `FROM ./modelo.gguf` y ejecuta `ollama create zen-completo -f Modelfile`.

## Problemas típicos
- «Error al importar»: el base no coincide con el del entrenamiento.
- Colab se queda sin GPU: espera un rato o prueba más tarde; el plan gratis tiene cupo.
- El modelo repite o inventa: más ejemplos, más variados, y menos pasos de entrenamiento.
