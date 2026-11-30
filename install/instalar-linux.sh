#!/bin/bash
# ZenAI — instalador de un clic para Linux
DIR="$(cd "$(dirname "$0")" && pwd)"
MODELO_INICIAL="huihui_ai/llama3.2-abliterate:3b"
RAW="https://raw.githubusercontent.com/luckicla/ZenAI/main/cli/zenai.js"
HOST="http://127.0.0.1:11434"

echo ""
echo "  ZenAI — instalando..."
echo ""

buscar_ollama() {
  for p in "/usr/local/bin/ollama" "/usr/bin/ollama" "$HOME/.local/bin/ollama"; do
    [ -x "$p" ] && { echo "$p"; return; }
  done
  command -v ollama 2>/dev/null
}

salir() { [ -t 0 ] && read -r -p "  Pulsa Enter para salir..."; exit 1; }

# sudo solo si no somos root
if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
tiene_systemd() { command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ] && systemctl cat ollama >/dev/null 2>&1; }

OLLAMA="$(buscar_ollama)"

# 1) Instalar Ollama (script oficial) si falta
if [ -z "$OLLAMA" ]; then
  echo "  [1/4] Instalando el motor de IA (solo la primera vez; pedirá tu contraseña)..."
  command -v curl >/dev/null 2>&1 || { echo "  ERROR: falta «curl». Instálalo (p. ej. sudo apt install curl) y vuelve a ejecutar."; salir; }
  if [ -n "$SUDO" ] && ! command -v sudo >/dev/null 2>&1; then
    echo "  ERROR: falta «sudo». Ejecuta este instalador como root o instala Ollama a mano: https://ollama.com/download/linux"
    salir
  fi
  if ! curl -fsSL https://ollama.com/install.sh | $SUDO sh; then
    echo "  ERROR: no se pudo instalar Ollama. Prueba a mano: https://ollama.com/download/linux"
    salir
  fi
  OLLAMA="$(buscar_ollama)"
  [ -z "$OLLAMA" ] && { echo "  ERROR: algo falló al instalar Ollama."; salir; }
  echo "        Motor instalado."
else
  echo "  [1/4] Motor de IA ya instalado."
fi

# 2) Encender el motor con poco gasto de batería
echo "  [2/4] Encendiendo el motor..."
if tiene_systemd; then
  # el servicio de Ollama lleva estas opciones (poca RAM y batería)
  CONF="/etc/systemd/system/ollama.service.d/zenai.conf"
  if [ ! -f "$CONF" ]; then
    $SUDO mkdir -p "$(dirname "$CONF")" && printf '[Service]\nEnvironment="OLLAMA_ORIGINS=*"\nEnvironment="OLLAMA_KEEP_ALIVE=2m"\nEnvironment="OLLAMA_NUM_PARALLEL=1"\nEnvironment="OLLAMA_MAX_LOADED_MODELS=1"\n' | $SUDO tee "$CONF" >/dev/null
    $SUDO systemctl daemon-reload
    $SUDO systemctl restart ollama
  else
    $SUDO systemctl start ollama
  fi
elif ! curl -s "$HOST/api/version" >/dev/null; then
  pkill -f "ollama serve" 2>/dev/null
  sleep 1
  OLLAMA_ORIGINS="*" OLLAMA_KEEP_ALIVE="2m" OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 \
    nohup "$OLLAMA" serve > "$HOME/.zenai-motor.log" 2>&1 &
fi
for i in $(seq 1 30); do
  curl -s "$HOST/api/version" >/dev/null && break
  sleep 1
done
if ! curl -s "$HOST/api/version" >/dev/null; then
  echo "  ERROR: el motor no arrancó. Mira: journalctl -u ollama  o  ~/.zenai-motor.log"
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
elif [ -f "$DIR/zenai.js" ]; then
  FUENTE="$DIR/zenai.js"
else
  FUENTE="$(mktemp --suffix=.js)"
  curl -fsSL -o "$FUENTE" "$RAW" || { echo "  AVISO: no se pudo descargar zenai.js; el comando no se instaló."; FUENTE=""; }
fi
if [ -n "$FUENTE" ]; then
  mkdir -p "$HOME/.zenai"
  cp "$FUENTE" "$HOME/.zenai/zenai.js"
  BIN="$HOME/.local/bin"; mkdir -p "$BIN"
  # Lanzador: usa Node si hay (>=18); si no, el Node que trae dentro la app ZenAI (.deb o AppImage)
  cat > "$BIN/zenai" <<'LANZADOR'
#!/bin/sh
JS="$HOME/.zenai/zenai.js"
if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" -ge 18 ] 2>/dev/null; then
  exec node "$JS" "$@"
fi
if [ -x /opt/ZenAI/zenai ]; then
  ELECTRON_RUN_AS_NODE=1 exec /opt/ZenAI/zenai "$JS" "$@"
fi
for D in "$HOME/Applications" "$HOME/Descargas" "$HOME/Downloads" "$HOME/.local/bin" "$HOME/Escritorio" "$HOME/Desktop"; do
  for A in "$D"/ZenAI-*.AppImage; do
    [ -x "$A" ] && ELECTRON_RUN_AS_NODE=1 exec "$A" "$JS" "$@"
  done
done
echo "zenai necesita la app ZenAI instalada o Node 18+ (https://nodejs.org)." >&2
exit 1
LANZADOR
  chmod +x "$BIN/zenai"
  if ! command -v node >/dev/null 2>&1 && [ ! -x /opt/ZenAI/zenai ]; then
    echo "  AVISO: para usar «zenai» instala también la app ZenAI (.deb o AppImage) o Node 18+."
  fi
  echo "        Instalado en $BIN/zenai"
  case ":$PATH:" in
    *":$BIN:"*) ;;
    *)
      LINEA='export PATH="$HOME/.local/bin:$PATH"'
      for rc in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"; do
        [ -f "$rc" ] || continue
        grep -qF "$LINEA" "$rc" 2>/dev/null || echo "$LINEA" >> "$rc"
      done
      echo "        Añadido $BIN al PATH: abre una terminal nueva para usar «zenai»."
      ;;
  esac
fi

# Abrir la app ZenAI si está instalada
if command -v gtk-launch >/dev/null 2>&1 && gtk-launch zenai >/dev/null 2>&1; then :
elif [ -x /opt/ZenAI/zenai ]; then nohup /opt/ZenAI/zenai >/dev/null 2>&1 &
else
  for D in "$HOME/Applications" "$HOME/Descargas" "$HOME/Downloads" "$HOME/.local/bin"; do
    for A in "$D"/ZenAI-*.AppImage; do
      [ -x "$A" ] && { nohup "$A" >/dev/null 2>&1 & break 2; }
    done
  done
fi

echo ""
echo "  Listo. Ya puedes cerrar esta ventana."
echo "  Cuando termines, ejecuta «apagar-linux.sh» para que el motor no gaste batería."
echo ""
