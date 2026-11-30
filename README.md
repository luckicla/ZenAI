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
```

Puedes ver todos los comandos con `zenai ayuda`.

## Estructura

| Carpeta | Qué hay |
|---|---|
| `app/` | App de escritorio (Electron) |
| `cli/` | Comando `zenai` (Node, sin dependencias) |
| `training/` | Guía, datos de ejemplo y cuaderno de Colab |
| `install/` | Instaladores de un clic para Mac y Windows |
| `docs/` | Web (GitHub Pages) |

## Publicar una versión

```bash
git tag v1.0.0 && git push origin v1.0.0
```

GitHub Actions compila la app para Mac (Intel y Apple Silicon) y Windows, y lo sube todo a Releases.

## Licencia

MIT © 2026 Lluc Puga ([luckicla](https://github.com/luckicla))
