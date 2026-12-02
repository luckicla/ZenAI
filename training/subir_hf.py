#!/usr/bin/env python3
"""ZenAI · sube una carpeta de modelo a Hugging Face (repo privado por defecto).

    HF_TOKEN=hf_… python subir_hf.py --carpeta /ruta/modelo --repo usuario/nombre [--privado 1] [--readme README.md]

El token llega SOLO por la variable de entorno HF_TOKEN: no se escribe en disco ni en el registro.
"""
import argparse
import json
import os
import sys

# lo que no tiene sentido subir: puntos de control intermedios, estado del optimizador, cachés
IGNORAR = ["checkpoint-*/**", "**/optimizer.pt", "**/scheduler.pt", "**/rng_state*.pth", "**/training_args.bin", ".git/**", "**/__pycache__/**", "**/.cache/**"]


def zen(**kw):
    print("##zen " + json.dumps(kw, ensure_ascii=False), flush=True)


def tamano(carpeta):
    total = 0
    for raiz, _, fs in os.walk(carpeta):
        for f in fs:
            try:
                total += os.path.getsize(os.path.join(raiz, f))
            except OSError:
                pass
    return total


def explicar(e):
    s, n = str(e), type(e).__name__
    if "401" in s or "Invalid user token" in s or "Unauthorized" in s:
        return "Hugging Face no acepta el token. Crea uno nuevo con permiso de escritura en huggingface.co/settings/tokens."
    if "403" in s:
        return "El token no tiene permiso para escribir en ese repo (o el repo es de otra cuenta u organización)."
    if "Connection" in n or "Timeout" in n:
        return "No hay conexión con Hugging Face. Revisa internet y vuelve a lanzar: lo que ya se subió no se repite."
    return f"Error al subir: {s.splitlines()[0] if s else n}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--carpeta", required=True)
    ap.add_argument("--repo", required=True)
    ap.add_argument("--privado", default="1")
    ap.add_argument("--readme", default="")
    a = ap.parse_args()
    token = os.environ.get("HF_TOKEN", "")
    if not token:
        sys.exit("Falta el token de Hugging Face.")
    from huggingface_hub import HfApi

    api = HfApi(token=token)
    try:
        zen(fase="Comprobar la cuenta", progreso=0.02)
        quien = api.whoami().get("name", "?")
        print(f"Conectado como {quien}.")
        privado = a.privado != "0"
        url = api.create_repo(repo_id=a.repo, repo_type="model", private=privado, exist_ok=True)
        print(f"Repo {'privado' if privado else 'público'}: {url}")
        gb = tamano(a.carpeta) / 1e9
        zen(fase=f"Subir {gb:.1f} GB", progreso=0.05, texto="Puede tardar: depende de tu conexión de subida")
        api.upload_folder(folder_path=a.carpeta, repo_id=a.repo, repo_type="model", commit_message="Subido con ZenAI", ignore_patterns=IGNORAR)
        if a.readme and os.path.exists(a.readme):
            zen(fase="Ficha del modelo", progreso=0.95)
            api.upload_file(path_or_fileobj=a.readme, path_in_repo="README.md", repo_id=a.repo, repo_type="model", commit_message="Ficha del modelo (ZenAI)")
    except Exception as e:
        sys.exit(explicar(e))
    enlace = f"https://huggingface.co/{a.repo}"
    zen(progreso=1.0, resultado={"repo": a.repo, "url": enlace, "privado": a.privado != "0"})
    print(f"\nListo: {enlace}")


if __name__ == "__main__":
    main()
