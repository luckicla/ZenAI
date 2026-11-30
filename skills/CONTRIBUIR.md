# Cómo crear y enviar una skill

Una skill de ZenAI es **solo datos** (un archivo `.json`): un prompt de sistema, parámetros y ejemplos. No lleva código ejecutable.

## Pasos

1. Haz un fork de `luckicla/ZenAI`.
2. Crea `skills/<id>.json` (el `id` en minúsculas, sin espacios, con guiones: `corrector-es`).
3. Añade su entrada en `skills/index.json` (lista `skills`) con el mismo `id`.
4. Valida los JSON: `python3 -m json.tool skills/<id>.json > /dev/null`.
5. Prueba la skill en la app («Skills» > importar `.json`) o con `zenai skill importar skills/<id>.json` y `zenai -s <id> "prueba"`, al menos con un modelo de 3B y otro de 7B.
6. Abre una Pull Request con el título `Skill: <nombre>` y una captura o un ejemplo de conversación.

## Plantilla `skills/<id>.json`

```json
{
  "id": "mi-skill",
  "nombre": "Mi skill",
  "version": "1.0.0",
  "autor": "tu-usuario-github",
  "sistema": "Eres un experto en… Reglas:\n1. …\n2. …",
  "parametros": { "temperature": 0.4, "top_p": 0.9 },
  "ejemplos": [
    { "user": "Ejemplo de pregunta", "assistant": "Ejemplo de respuesta ideal" }
  ],
  "por_modelo": {
    "llama3.2": {
      "sistema_extra": "Instrucciones cortas y directas para modelos pequeños.",
      "parametros": { "temperature": 0.25 }
    },
    "qwen2.5": {
      "sistema_extra": "Responde siempre en español.",
      "parametros": { "temperature": 0.4 }
    }
  },
  "sugerencias": ["Primera idea de prompt", "Segunda", "Tercera"],
  "tipos_entrada": ["texto"],
  "variables": [
    { "id": "idioma", "nombre": "Idioma destino", "defecto": "inglés" }
  ]
}
```

`variables` es opcional: usa `{{id}}` dentro de `sistema` (por ejemplo `{{idioma}}`).

## Entrada en `skills/index.json`

```json
{
  "id": "mi-skill",
  "nombre": "Mi skill",
  "autor": "tu-usuario-github",
  "icono": "✨",
  "categoria": "utilidades",
  "desc": "Una frase que explique qué hace.",
  "version": "1.0.0",
  "tipos_entrada": ["texto"],
  "modelos_recomendados": ["qwen2.5:7b"],
  "min_params": "3B",
  "sin_censura": false,
  "descargas": 0
}
```

Categorías válidas: `escritura`, `codigo`, `estudio`, `trabajo`, `negocio`, `creatividad`, `vision`, `utilidades`, `sin-censura`, `ciberseguridad`.
`tipos_entrada`: `texto`, `imagen`, `video`, `archivo`. Deja `descargas` en `0`.

## Campos

| Campo | Qué es |
|---|---|
| `sistema` | Prompt de sistema en español. Dale un rol, reglas numeradas y un formato de salida. |
| `parametros` | Opciones de Ollama (`temperature`, `top_p`, `top_k`, `repeat_penalty`, `num_predict`). |
| `ejemplos` | 1 a 3 pares `user`/`assistant` (few-shot). Que sean cortos y buenos. |
| `por_modelo` | Ajustes por familia. La clave es un prefijo del tag (`llama3.2`, `qwen2.5`, `qwen2.5-coder`, `deepseek-r1`, `llava`, `dolphin`); se usa la clave más larga que sea prefijo del modelo en uso. `sistema_extra` se añade al sistema. |
| `sugerencias` | 3 prompts de ejemplo que se muestran al activar la skill. |

## Buenas prácticas

- **Español claro** y un solo objetivo por skill. Mejor una skill buena que una que lo haga todo.
- **Formato de salida explícito** (secciones, tablas, JSON si hace falta).
- **Modelos pequeños (3B):** en `por_modelo` da instrucciones más cortas y directas, y baja la temperatura (0.1 a 0.3 para tareas de precisión).
- **Modelos de razonamiento** (`deepseek-r1`): pídeles que piensen primero y que la respuesta final no repita el razonamiento; temperatura ~0.6.
- **Visión:** `tipos_entrada` con `imagen` o `video` y modelos como `llava`.
- **Honestidad:** que no inventen datos (precios, cifras, citas); que dejen `[___]` si falta algo.
- Los ejemplos no deben incluir datos personales reales.

## Qué no se acepta

- Código ejecutable, enlaces a scripts o instrucciones para instalar cosas. Si necesitas código, haz un **plugin** (ver `plugins/CONTRIBUIR.md`).
- Contenido que dé instrucciones reales para hacer daño, ni sexualidad con menores, ni acoso, ni suplantación de personas reales.
- Skills `sin_censura: true` solo en la categoría `sin-censura`, marcadas así en el índice, con la recomendación de modelos adecuados (dolphin, abliterated) y los límites claros en el prompt.
- Copias de prompts con licencia incompatible. Todo el contenido se publica bajo licencia MIT.

## Revisión

Se comprueba que los JSON son válidos, que el `id` coincide con el nombre del archivo y con el índice, que el prompt es útil y que no hay contenido prohibido. Puede que pidamos cambios en la PR.
