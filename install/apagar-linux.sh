#!/bin/bash
# ZenAI — apagar la app y el motor (para no gastar batería)
# Versión (el flujo de publicación sustituye el marcador; sin sustituir = desarrollo)
ZENAI_VERSION="__ZENAI_VERSION__"
case "$ZENAI_VERSION" in __ZENAI*) ZENAI_VERSION="desarrollo" ;; esac
if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
pkill -x zenai 2>/dev/null
# si Ollama corre como servicio (systemd), se para el servicio; si no, se cierra el proceso
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet ollama 2>/dev/null; then
  $SUDO systemctl stop ollama || echo "  AVISO: no se pudo parar el servicio. Prueba: sudo systemctl stop ollama"
fi
pkill -f "ollama serve" 2>/dev/null
pkill -f "ollama runner" 2>/dev/null
echo ""
echo "  ZenAI $ZENAI_VERSION apagado. Ya no gasta batería."
echo "  Para volver a encender el motor: zenai encender  (o  sudo systemctl start ollama)"
echo ""
