#!/bin/bash
# Versión (el flujo de publicación sustituye el marcador; sin sustituir = desarrollo)
ZENAI_VERSION="__ZENAI_VERSION__"
case "$ZENAI_VERSION" in __ZENAI*) ZENAI_VERSION="desarrollo" ;; esac
osascript -e 'quit app "ZenAI"' 2>/dev/null
osascript -e 'quit app "Ollama"' 2>/dev/null
pkill -f "ollama serve" 2>/dev/null
pkill -f "ollama runner" 2>/dev/null
echo ""
echo "  ZenAI $ZENAI_VERSION apagado. Ya no gasta batería."
echo ""
