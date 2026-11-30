#!/bin/bash
osascript -e 'quit app "ZenAI"' 2>/dev/null
osascript -e 'quit app "Ollama"' 2>/dev/null
pkill -f "ollama serve" 2>/dev/null
pkill -f "ollama runner" 2>/dev/null
echo ""
echo "  ZenAI apagado. Ya no gasta batería."
echo ""
