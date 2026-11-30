#!/bin/bash
# ZenAI — instalador de un clic
DIR="$(cd "$(dirname "$0")" && pwd)"
MODELO_INICIAL="huihui_ai/llama3.2-abliterate:3b"
RAW="https://raw.githubusercontent.com/luckicla/ZenAI/main/cli/zenai.js"
HOST="http://127.0.0.1:11434"

echo ""
echo "  ZenAI — instalando..."
echo ""

buscar_ollama() {
  for p in "/Applications/Ollama.app/Contents/Resources/ollama" \
           "$HOME/Applications/Ollama.app/Contents/Resources/ollama" \
           "/usr/local/bin/ollama" "/opt/homebrew/bin/ollama"; do
    [ -x "$p" ] && { echo "$p"; return; }
  done
  command -v ollama 2>/dev/null
}

salir() { read -r -p "  Pulsa Enter para salir..."; exit 1; }

OLLAMA="$(buscar_ollama)"

# 1) Instalar Ollama si falta
if [ -z "$OLLAMA" ]; then
  echo "  [1/4] Instalando el motor de IA (solo la primera vez)..."
  TMP="$(mktemp -d)"
  mkdir -p "$TMP/x"
  if curl -fL --progress-bar -o "$TMP/o.zip" "https://ollama.com/download/Ollama-darwin.zip"; then
    ditto -x -k "$TMP/o.zip" "$TMP/x"
  elif curl -fL --progress-bar -o "$TMP/o.dmg" "https://ollama.com/download/Ollama.dmg"; then
    mkdir -p "$TMP/mnt"
    hdiutil attach -nobrowse -quiet -mountpoint "$TMP/mnt" "$TMP/o.dmg"
    cp -R "$TMP/mnt/Ollama.app" "$TMP/x/"
    hdiutil detach -quiet "$TMP/mnt"
  else
    echo "  ERROR: no se pudo descargar Ollama. ¿Tienes internet?"
    salir
  fi
  DEST="/Applications"; [ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
  rm -rf "$DEST/Ollama.app"
  ditto "$TMP/x/Ollama.app" "$DEST/Ollama.app"
  xattr -dr com.apple.quarantine "$DEST/Ollama.app" 2>/dev/null
  rm -rf "$TMP"
  OLLAMA="$(buscar_ollama)"
  [ -z "$OLLAMA" ] && { echo "  ERROR: algo falló al instalar Ollama."; salir; }
  echo "        Motor instalado."
else
  echo "  [1/4] Motor de IA ya instalado."
fi

# 2) Encender el motor con poco gasto de batería
echo "  [2/4] Encendiendo el motor..."
launchctl setenv OLLAMA_ORIGINS "*" 2>/dev/null
launchctl setenv OLLAMA_KEEP_ALIVE "2m" 2>/dev/null
launchctl setenv OLLAMA_NUM_PARALLEL "1" 2>/dev/null
launchctl setenv OLLAMA_MAX_LOADED_MODELS "1" 2>/dev/null
codigo=$(curl -s -o /dev/null -w "%{http_code}" -H "Origin: null" "$HOST/api/version")
if [ "$codigo" != "200" ]; then
  osascript -e 'quit app "Ollama"' 2>/dev/null
  pkill -f "ollama serve" 2>/dev/null
  sleep 1
  OLLAMA_ORIGINS="*" OLLAMA_KEEP_ALIVE="2m" OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 \
    nohup "$OLLAMA" serve > "$HOME/.zenai-motor.log" 2>&1 &
  for i in $(seq 1 30); do
    curl -s "$HOST/api/version" >/dev/null && break
    sleep 1
  done
fi
if ! curl -s "$HOST/api/version" >/dev/null; then
  echo "  ERROR: el motor no arrancó. Mira ~/.zenai-motor.log"
  salir
fi

# 3) Modelo inicial
if ! "$OLLAMA" list 2>/dev/null | grep -q "^$MODELO_INICIAL"; then
  echo "  [3/4] Descargando $MODELO_INICIAL (~2 GB, solo la primera vez)..."
  "$OLLAMA" pull "$MODELO_INICIAL" || { echo "  ERROR: no se pudo descargar el modelo."; salir; }
else
  echo "  [3/4] Modelo $MODELO_INICIAL ya descargado."
fi

# 4) Comando zenai
echo "  [4/4] Instalando el comando zenai..."
FUENTE=""
if [ -f "$DIR/../cli/zenai.js" ]; then
  FUENTE="$DIR/../cli/zenai.js"
else
  FUENTE="$(mktemp -t zenai).js"
  curl -fsSL -o "$FUENTE" "$RAW" || { echo "  AVISO: no se pudo descargar zenai.js; el comando no se instaló."; FUENTE=""; }
fi
if [ -n "$FUENTE" ]; then
  mkdir -p "$HOME/.zenai"
  cp "$FUENTE" "$HOME/.zenai/zenai.js"
  BIN=""
  if [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then BIN="/usr/local/bin"
  else BIN="$HOME/.local/bin"; mkdir -p "$BIN"; fi
  # Lanzador: usa Node si hay (>=18); si no, el Node que trae dentro la app ZenAI
  cat > "$BIN/zenai" <<'LANZADOR'
#!/bin/sh
JS="$HOME/.zenai/zenai.js"
if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" -ge 18 ] 2>/dev/null; then
  exec node "$JS" "$@"
fi
for APP in "/Applications/ZenAI.app" "$HOME/Applications/ZenAI.app"; do
  if [ -x "$APP/Contents/MacOS/ZenAI" ]; then
    ELECTRON_RUN_AS_NODE=1 exec "$APP/Contents/MacOS/ZenAI" "$JS" "$@"
  fi
done
echo "zenai necesita la app ZenAI instalada o Node 18+ (https://nodejs.org)." >&2
exit 1
LANZADOR
  chmod +x "$BIN/zenai"
  if ! command -v node >/dev/null 2>&1 && [ ! -d /Applications/ZenAI.app ] && [ ! -d "$HOME/Applications/ZenAI.app" ]; then
    echo "  AVISO: para usar «zenai» instala también la app ZenAI (.dmg) o Node 18+."
  fi
  echo "        Instalado en $BIN/zenai"
  case ":$PATH:" in
    *":$BIN:"*) ;;
    *)
      LINEA='export PATH="$HOME/.local/bin:$PATH"'
      for rc in "$HOME/.zshrc" "$HOME/.bash_profile"; do
        [ -f "$rc" ] || [ "$rc" = "$HOME/.zshrc" ] || continue
        grep -qF "$LINEA" "$rc" 2>/dev/null || echo "$LINEA" >> "$rc"
      done
      echo "        Añadido $BIN al PATH: abre una terminal nueva para usar «zenai»."
      ;;
  esac
fi

# Abrir la app ZenAI si está instalada
for app in "/Applications/ZenAI.app" "$HOME/Applications/ZenAI.app"; do
  [ -d "$app" ] && { open "$app"; break; }
done

echo ""
echo "  Listo. Ya puedes cerrar esta ventana."
echo "  Cuando termines, abre «Apagar ZenAI» para que no gaste batería."
echo ""
