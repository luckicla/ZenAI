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
  "icono_svg": "iconos/mi-skill.svg",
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
| `icono` | Emoji de respaldo (se ve si el SVG no carga). |
| `icono_svg` | Ruta relativa a `skills/` del icono: `iconos/<id>.svg`. Va también en `skills/<id>.json`. Ver «Icono». |
| `sugerencias` | 3 prompts de ejemplo que se muestran al activar la skill. |

## Icono

Cada skill de la tienda lleva un icono propio en `skills/iconos/<id>.svg` (el mismo nombre que el `id`). Reglas:

- **SVG** de 64×64 px de tamaño, **máximo 8 KB**.
- **Sin scripts ni referencias externas**: nada de `<script>`, `on*`, `style`, `<foreignObject>`, `<image>`, `href` a URLs ni fuentes. Solo formas (`path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`, `g`), `defs` y degradados. La app reconstruye el SVG con una lista blanca y descarta el resto.
- Estilo del set: **solo el trazo**, sin fondo ni degradados. Un glifo de línea (trazo de 3 sobre una rejilla de 64, extremos redondeados) en `#8B5CFF`, con `id="zen-linea"` en la etiqueta `<svg>`: así la app y la web lo pintan con el color del tema (violeta, menta o verde en el modo Ciberseguridad). Tiene que leerse bien a 20 px.
- Lo más fácil es usar un glifo de la galería: `node -e "process.stdout.write(require('./app/iconos.js').linea('code'))" > skills/iconos/<id>.svg` (la lista sale con `require('./app/iconos.js').glifos()`). Copia el mismo archivo a `docs/img/iconos/<id>.svg` para la web.
- `icono` (emoji) es opcional: solo se ve si el SVG no carga. Añade `"icono_svg": "iconos/<id>.svg"` en el json y en el índice.

Las skills **propias** (editor de la app) pueden elegir un glifo de la galería con un color, o subir un PNG/SVG de hasta 64 KB (se reduce a 128 px y se guarda dentro de la skill en `icono_img`). Ese campo no se usa en la tienda.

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
