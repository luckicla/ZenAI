# Cómo se publica ZenAI

- **Publicar = push a `main`.** El workflow `.github/workflows/release.yml` compila Mac (Intel y Apple Silicon), Windows y Linux en paralelo, y un job final crea la release con el `GITHUB_TOKEN` del propio workflow. Nadie crea etiquetas a mano.
- Los cambios que solo tocan `docs/`, `notas/` o archivos `.md` no publican. La web se despliega aparte con `web.yml`.
- **Versión automática:** `1.2.<run_number − 8>`, (1.1.x antes; desde la 1.2.0 se resta 8). Se mete en la app con `npm version` y en los instaladores y el CLI sustituyendo `__ZENAI_VERSION__`.
- **Releases:**
  - `vX.Y.Z`: una por versión, con todos los archivos.
  - `app-latest`: fija y se sobrescribe siempre, con nombres que no cambian (`ZenAI-mac-arm64.dmg`, `ZenAI-win-x64.exe`, `ZenAI-linux-x86_64.AppImage`…). Lleva un `version-<plataforma>.txt` con «<versión> <sha256>».
- La app y la web usan `app-latest`. La app no instala nada si el sha256 no coincide.
- Los secretos, si algún día hacen falta (firma), van solo en GitHub Secrets.

Para vigilar una publicación:
```
gh api "repos/luckicla/ZenAI/actions/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.status) \(.conclusion) \(.run_number)"'
gh api repos/luckicla/ZenAI/actions/runs/<ID>/jobs --jq '.jobs[] | "\(.name) \(.conclusion)"'
gh run view <ID> --log-failed   # si algo falla
```
