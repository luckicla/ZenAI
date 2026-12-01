# Cómo crear y enviar un plugin

Un plugin añade **herramientas** que el modelo puede llamar (tool calling de Ollama). Solo funcionan con modelos que tengan el tipo `herramientas` en el catálogo.

> Los plugins ejecutan código: instala solo los que entiendas o de confianza.

## Estructura

```
plugins/<id>/
  manifest.json
  main.js
  icono.svg        (opcional, recomendado)
```

También se pueden empaquetar en un `.zip` con esos archivos en la raíz.

## manifest.json

```json
{
  "id": "mi-plugin",
  "nombre": "Mi plugin",
  "version": "1.0.0",
  "autor": "tu-usuario-github",
  "icono": "🔧",
  "icono_svg": "icono.svg",
  "desc": "Una frase que explique qué hace.",
  "permisos": ["red:api.ejemplo.com"],
  "herramientas": [
    {
      "name": "mi_herramienta",
      "description": "Qué hace y cuándo debe usarla el modelo.",
      "parameters": {
        "type": "object",
        "properties": {
          "texto": { "type": "string", "description": "Qué es este parámetro" }
        },
        "required": ["texto"]
      }
    }
  ]
}
```

- `id`: minúsculas con guiones, igual que la carpeta.
- `herramientas[].name`: letras, números y `_`, único en el plugin. `parameters` es un JSON Schema.
- `icono` es un emoji de respaldo. `icono_svg` (siempre `"icono.svg"`) apunta al icono de la carpeta; ver «Icono».
- La `description` de cada herramienta es lo que lee el modelo: sé concreto sobre cuándo usarla.

## Icono

`plugins/<id>/icono.svg`, junto a `manifest.json`:

- **SVG de 64×64** (`viewBox="0 0 64 64"`), **máximo 8 KB**.
- **Sin scripts ni referencias externas**: nada de `<script>`, `on*`, `style`, `<foreignObject>`, `<image>`, `href` a URLs ni fuentes. Solo formas, `defs` y degradados; la app lo reconstruye con una lista blanca y descarta el resto.
- Estilo del set: squircle con degradado y un glifo de línea blanco centrado (trazo de 2,5 a 3 px, extremos redondeados) que se lea bien a 20 px. Los plugins de la tienda usan el degradado menta a violeta de la marca.
- Al instalar desde carpeta o `.zip`, si trae `icono.svg` se usa; si no, se ve el emoji de `icono`.

## Permisos (lista cerrada)

| Permiso | Qué permite |
|---|---|
| `red:<dominio>` | `api.fetch` a ese dominio exacto (uno por dominio, por ejemplo `red:es.wikipedia.org`). Cualquier otro se bloquea. |
| `portapapeles` | `api.portapapeles.leer()` |
| `archivos-lectura` | `api.archivo.leer()` (el usuario elige el archivo en un diálogo) |

Sin permisos, el plugin solo puede calcular. Pide el mínimo posible: al instalar se muestran los permisos y el usuario debe aceptarlos.

## main.js

Corre **aislado** en un iframe con sandbox: sin Node, sin DOM de la app, sin acceso a archivos ni a la red salvo `api`. Tiene dos globales:

```js
// zenai.herramienta(nombre, async (args, api) => resultado)
zenai.herramienta('mi_herramienta', async (args, api) => {
  const r = await api.fetch('https://api.ejemplo.com/datos?q=' + encodeURIComponent(args.texto));
  const datos = await r.json();
  return { resultado: datos.valor };
});
```

- `args`: objeto con los parámetros que definiste en el schema (valídalos: el modelo puede equivocarse).
- Devuelve un objeto o texto (serializable en JSON). Para errores, devuelve `{ error: "mensaje claro" }`; no lances excepciones sin capturar.
- Máximo **20 s** por llamada; después se cancela.

### La API `api`

| Función | Permiso | Descripción |
|---|---|---|
| `api.fetch(url, opciones?)` | `red:<dominio>` | Petición HTTP(S) validada por el proceso principal: solo dominios declarados. Devuelve una respuesta con `ok`, `status`, `json()` y `text()`. |
| `api.portapapeles.leer()` | `portapapeles` | Devuelve el texto copiado. |
| `api.archivo.leer()` | `archivos-lectura` | Abre un diálogo; devuelve el contenido del archivo que elija el usuario. |

Si no declaras el permiso, la función no existe. No hay escritura de archivos, ni ejecución de comandos, ni acceso al resto de la app.

## Seguridad

- Nada de `eval`, `new Function`, ofuscación ni código descargado de fuera: el código debe poder leerse entero.
- No envíes datos del usuario a servicios que no sean imprescindibles; sin analítica ni rastreo.
- No pidas claves de API ni contraseñas al usuario dentro del plugin.
- Usa APIs públicas gratuitas y estables, sin clave si es posible (Open-Meteo, Wikipedia…).
- Trata la respuesta de la red como datos no fiables: no la ejecutes ni confíes en su formato (usa comprobaciones y `try/catch`).
- Limita el tamaño de lo que devuelves (recorta textos largos) para no llenar el contexto del modelo.

## Cómo enviarlo

1. Haz un fork de `luckicla/ZenAI` y crea `plugins/<id>/manifest.json`, `plugins/<id>/main.js` y `plugins/<id>/icono.svg`.
2. Añade la entrada en `plugins/index.json`:
   ```json
   { "id": "mi-plugin", "nombre": "Mi plugin", "autor": "tu-usuario-github", "icono": "🔧", "icono_svg": "icono.svg", "desc": "…", "version": "1.0.0", "permisos": ["red:api.ejemplo.com"], "herramientas": ["mi_herramienta"], "descargas": 0 }
   ```
3. Comprueba: `python3 -m json.tool plugins/<id>/manifest.json > /dev/null` y `node --check plugins/<id>/main.js`.
4. Prueba el plugin en la app (Plugins > Añadir desde carpeta) con un modelo con herramientas (por ejemplo `qwen2.5:7b` o `llama3.1:8b`).
5. Abre una Pull Request `Plugin: <nombre>` explicando qué hace, qué permisos pide y por qué.

## Revisión

Se lee todo el código. Se rechaza lo que pida permisos innecesarios, haga peticiones no declaradas, esconda lógica o intente salir del sandbox. Licencia MIT.
