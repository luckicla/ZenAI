"""Descarga un dataset de Hugging Face y lo guarda en JSONL (lo usa el trabajo «datos-convertir» de ZenAI).

    python datos_hf.py usuario/dataset --split train --max 10000 --salida hf.jsonl [--config nombre]

Va en streaming: no baja el dataset entero si solo quieres las primeras filas.
Imprime líneas «##zen {json}» con el progreso para la app.
"""
import argparse
import json
import sys


def a_json(v):
    """Valores de un dataset (fechas, bytes, arrays de numpy…) → algo que json pueda escribir."""
    if isinstance(v, (str, int, float, bool)) or v is None:
        return v
    if isinstance(v, dict):
        return {str(k): a_json(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [a_json(x) for x in v]
    if isinstance(v, bytes):
        return v.decode("utf-8", "replace")
    if hasattr(v, "tolist"):
        return a_json(v.tolist())
    return str(v)


def linea(fila):
    return json.dumps(a_json(fila), ensure_ascii=False)


def zen(**d):
    print("##zen " + json.dumps(d, ensure_ascii=False), flush=True)


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("nombre")
    p.add_argument("--split", default="train")
    p.add_argument("--config", default=None)
    p.add_argument("--max", type=int, default=10000)
    p.add_argument("--salida", default="hf.jsonl")
    a = p.parse_args(argv)

    from datasets import load_dataset  # aquí y no arriba: las pruebas cargan este archivo sin tener «datasets»

    zen(fase="Descargando " + a.nombre, progreso=0.0)
    try:
        ds = load_dataset(a.nombre, a.config, split=a.split, streaming=True)
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        if "Config name is missing" in msg or "available configs" in msg.lower():
            print("Este dataset tiene varias configuraciones: indica una en «Configuración». " + msg, file=sys.stderr)
        elif "split" in msg.lower():
            print("No existe el split «" + a.split + "». " + msg, file=sys.stderr)
        else:
            print("No pude abrir " + a.nombre + ": " + msg, file=sys.stderr)
        sys.exit(1)
    n = 0
    with open(a.salida, "w", encoding="utf-8") as f:
        for fila in ds:
            f.write(linea(fila) + "\n")
            n += 1
            if n % 200 == 0:
                zen(progreso=min(0.99, n / a.max) if a.max else 0.5, texto=str(n) + " filas")
            if a.max and n >= a.max:
                break
    zen(progreso=1, texto=str(n) + " filas", resultado={"filas_hf": n})
    if not n:
        print("El dataset no tiene filas en el split «" + a.split + "».", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
