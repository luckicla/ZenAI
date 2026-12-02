#!/usr/bin/env python3
"""ZenAI · fusiona modelos con mergekit y los importa en Ollama.

    python fusionar.py --config config.yml --salida salida --nombre zen-mezcla --cuant q4_K_M [--sistema "..."] [--modelos '["org/a", "/ruta/b"]']

La app genera config.yml (método, modelos, pesos, dtype). Este script:
  1) comprueba que todos los modelos son de la misma arquitectura (lee config.json local o de Hugging Face),
  2) lanza mergekit-yaml en la CPU con poca RAM (--lazy-unpickle) y va contando el progreso,
  3) importa la carpeta safetensors en Ollama con «ollama create --quantize» (como entrenar_local.py).
Imprime líneas «##zen {json}» que ZenAI muestra en la interfaz. Lo de arriba no importa torch: las funciones puras se pueden probar sin él.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys


def zen(**kw):
    print("##zen " + json.dumps(kw, ensure_ascii=False), flush=True)


# ---------- lógica pura (se prueba sin mergekit ni torch) ----------
def clave_arquitectura(cfg):
    arq = (cfg.get("architectures") or [None])[0] or cfg.get("model_type") or "?"
    return arq, cfg.get("num_hidden_layers"), cfg.get("hidden_size"), cfg.get("vocab_size")


def comprobar_arquitecturas(configs):
    """configs: lista de (nombre, dict de config.json). Devuelve '' si se pueden fusionar o el motivo en español."""
    configs = [(n, c) for n, c in configs if c]
    if len(configs) < 2:
        return ""
    n0, c0 = configs[0]
    a = clave_arquitectura(c0)
    for n, c in configs[1:]:
        b = clave_arquitectura(c)
        if a[0] != b[0]:
            return f"No son de la misma arquitectura: {n0} es {a[0]} y {n} es {b[0]}. Solo se pueden fusionar afinados del mismo modelo base."
        if a[1] != b[1] or a[2] != b[2]:
            return f"Tienen distinto tamaño ({n0}: {a[1]} capas de {a[2]}; {n}: {b[1]} capas de {b[2]}). Elige variantes del mismo tamaño."
        if a[3] and b[3] and a[3] != b[3]:
            return f"El vocabulario no coincide ({a[3]} frente a {b[3]} en {n}). Suelen ser versiones distintas del modelo base."
    return ""


_PCT = re.compile(r"(\d{1,3})%\|")


def progreso_de_linea(linea):
    """Barra de tqdm de mergekit («Executing graph:  45%|####  | 123/270») → 0.45, o None."""
    m = _PCT.search(linea or "")
    if not m:
        return None
    return max(0.0, min(1.0, int(m.group(1)) / 100))


def opciones_mergekit(ayuda, cuda=False):
    """Elige las opciones de mergekit-yaml que existen en la versión instalada (salen de --help)."""
    quiero = ["--copy-tokenizer", "--lazy-unpickle", "--allow-crimes", "--out-shard-size"]
    if cuda:
        quiero += ["--cuda", "--low-cpu-memory"]
    args = []
    for o in quiero:
        if re.search(re.escape(o) + r"\b", ayuda or ""):
            args += [o, "2B"] if o == "--out-shard-size" else [o]
    return args


def modelfile(desde, sistema):
    txt = f"FROM {os.path.abspath(desde)}\n"
    if sistema:
        txt += 'SYSTEM """' + sistema.replace('"""', '"') + '"""\n'
    return txt + "PARAMETER temperature 0.7\n"


# ---------- pasos con efectos ----------
def leer_config(ref):
    if os.path.isabs(ref):
        try:
            with open(os.path.join(ref, "config.json"), encoding="utf-8") as f:
                return json.load(f)
        except OSError:
            return None
    try:
        from huggingface_hub import hf_hub_download
        with open(hf_hub_download(ref, "config.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:  # repo privado, sin red, nombre mal escrito…
        msg = str(e).splitlines()[0] if str(e) else type(e).__name__
        if "404" in msg or "RepositoryNotFound" in type(e).__name__:
            sys.exit(f"No encuentro el repo {ref} en Hugging Face. Revisa el nombre (usuario/modelo).")
        if "401" in msg or "403" in msg or "Gated" in type(e).__name__:
            sys.exit(f"{ref} es privado o pide aceptar la licencia. Acéptala en huggingface.co/{ref} y entra con «huggingface-cli login».")
        print(f"Aviso: no pude leer config.json de {ref} ({msg}); sigo sin comprobar la arquitectura.")
        return None


def binario_mergekit():
    d = os.path.dirname(sys.executable)
    for n in ("mergekit-yaml", "mergekit-yaml.exe"):
        p = os.path.join(d, n)
        if os.path.exists(p):
            return [p]
    p = shutil.which("mergekit-yaml")
    if p:
        return [p]
    sys.exit("No encuentro mergekit-yaml en el entorno de Python de ZenAI. Borra ~/.zenai/py y vuelve a lanzar para reinstalarlo.")


def fusionar(cmd, config, salida):
    ayuda = subprocess.run(cmd + ["--help"], capture_output=True, text=True).stdout
    cuda = False
    try:
        import torch
        cuda = torch.cuda.is_available()
    except Exception:
        pass
    args = cmd + [config, salida] + opciones_mergekit(ayuda, cuda)
    print("Ejecuto:", " ".join(args), flush=True)
    p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=0)
    buf, ultimo = b"", -1.0
    while True:
        c = p.stdout.read(1)
        if not c:
            break
        if c in (b"\r", b"\n"):
            linea = buf.decode("utf-8", "replace")
            buf = b""
            pr = progreso_de_linea(linea)
            if pr is not None:
                if pr - ultimo >= 0.02 or pr == 1.0:
                    ultimo = pr
                    zen(progreso=0.05 + pr * 0.75, texto=f"Fusionando capas: {round(pr * 100)} %")
            elif linea.strip():
                print(linea, flush=True)
        else:
            buf += c
    if p.wait() != 0:
        sys.exit("mergekit falló (mira el registro). Si dice «out of memory» o se cierra sin más, libera RAM o usa dtype bfloat16.")


def importar(nombre, salida, cuant, sistema):
    ollama = os.environ.get("OLLAMA_BIN") or shutil.which("ollama")
    mf = os.path.join(salida, "Modelfile")
    with open(mf, "w", encoding="utf-8") as f:
        f.write(modelfile(salida, sistema))
    q = [] if cuant in ("", "f16") else ["--quantize", cuant]
    manual = f"ollama create {nombre} -f {mf}" + (" " + " ".join(q) if q else "")
    if not ollama:
        print(f"No encuentro Ollama. Impórtalo a mano con:  {manual}")
        return False
    r = subprocess.run([ollama, "create", nombre, "-f", mf] + q)
    if r.returncode != 0:
        sys.exit("Ollama no pudo importar el modelo fusionado (suele pasar con arquitecturas que Ollama no sabe leer desde safetensors). "
                 f"Conviértelo a GGUF con llama.cpp (convert_hf_to_gguf.py {salida}) e impórtalo desde Cuantizar › archivo .gguf. A mano:  {manual}")
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--salida", required=True)
    ap.add_argument("--nombre", required=True)
    ap.add_argument("--cuant", default="q4_K_M")
    ap.add_argument("--sistema", default="")
    ap.add_argument("--metodo", default="")
    ap.add_argument("--modelos", default="[]")
    a = ap.parse_args()

    zen(fase="Comprobar los modelos", progreso=0.01)
    refs = json.loads(a.modelos or "[]")
    mal = comprobar_arquitecturas([(os.path.basename(r) if os.path.isabs(r) else r, leer_config(r)) for r in refs])
    if mal:
        sys.exit(mal)

    zen(fase="Fusionar con mergekit", progreso=0.05, texto="Descarga los modelos que falten y mezcla capa a capa")
    fusionar(binario_mergekit(), a.config, a.salida)
    shutil.copy(a.config, os.path.join(a.salida, "config.yml"))
    with open(os.path.join(a.salida, "zenai.json"), "w", encoding="utf-8") as f:
        json.dump({"fusion": True, "metodo": a.metodo, "modelos": refs, "sistema": a.sistema}, f, ensure_ascii=False, indent=2)

    zen(fase="Importar en Ollama", progreso=0.82, texto=f"Cuantizando a {a.cuant}" if a.cuant not in ("", "f16") else "Sin cuantizar (16 bits)")
    ok = importar(a.nombre, a.salida, a.cuant, a.sistema)
    zen(progreso=1.0, resultado={"modelo": a.nombre if ok else "", "carpeta": os.path.abspath(a.salida)})
    print(f"\nListo. {'Úsalo con:  zenai -m ' + a.nombre if ok else 'Pesos en ' + a.salida}")


if __name__ == "__main__":
    main()
