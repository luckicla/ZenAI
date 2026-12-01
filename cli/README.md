# zenai (CLI)

Chat con tu IA local desde la terminal. Necesita [Ollama](https://ollama.com) y Node 18 o superior (bases de datos: Node 22.13+ o `sqlite3`). Sin dependencias.

```
zenai                      chat interactivo
zenai "pregunta"           respuesta rápida
zenai -m qwen2.5:7b        elegir modelo
zenai modelos | bajar <m> | borrar <m>
zenai entrenar             crear modelo personalizado (zen-…)
zenai lora adaptador.gguf --base llama3.2:3b --nombre zen-lora
zenai ahorro on|off
zenai encender | apagar
zenai --host http://IP:11434
zenai yo añadir|recuerda|buscar|lista|borrar      Mi info (tus datos, en local)
zenai --yo | --critico "pregunta"                 con Mi info · modo crítico
zenai datos validar|convertir|dividir|generar|texto|constitucion|evaluar
zenai entrenar script                             script para entrenar en tu GPU
zenai bd crear|preguntar|sql|esquema|importar     bases de datos SQLite
zenai mcp                                         servidor MCP (Claude Code, Codex…)
```

En el chat: `/modelo /nuevo /ahorro /sistema /skill /web /yo /recuerda /critico /contexto /salir`. Ctrl+C corta la respuesta.
Configuración compartida con la app: `~/.zenai/config.json`.

Instalación manual: `chmod +x zenai.js && ln -s "$PWD/zenai.js" ~/.local/bin/zenai`
