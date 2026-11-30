# zenai (CLI)

Chat con tu IA local desde la terminal. Necesita [Ollama](https://ollama.com) y Node 18 o superior. Sin dependencias.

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
```

En el chat: `/modelo /nuevo /ahorro /sistema /salir`. Ctrl+C corta la respuesta.
Configuración compartida con la app: `~/.zenai/config.json`.

Instalación manual: `chmod +x zenai.js && ln -s "$PWD/zenai.js" ~/.local/bin/zenai`
