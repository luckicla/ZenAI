"""Diagnóstico del entorno de entrenamiento de ZenAI: versiones y memoria de la gráfica.
Escribe diagnostico.json en la carpeta del trabajo. No falla si falta una librería: lo anota."""
import json
import importlib
import importlib.metadata as md


def version(paquete):
    try:
        return md.version(paquete)
    except Exception:
        return None


def diagnostico():
    d = {"python": None, "torch": None, "cuda_disponible": False, "cuda": None, "gpu": None,
         "vram_total_gb": None, "vram_libre_gb": None, "unsloth": version("unsloth"),
         "bitsandbytes": version("bitsandbytes"), "transformers": version("transformers"),
         "peft": version("peft"), "trl": version("trl"), "errores": []}
    import sys
    d["python"] = sys.version.split()[0]
    try:
        torch = importlib.import_module("torch")
        d["torch"] = torch.__version__
        d["cuda"] = getattr(torch.version, "cuda", None)
        d["cuda_disponible"] = bool(torch.cuda.is_available())
        if d["cuda_disponible"]:
            libre, total = torch.cuda.mem_get_info()
            d["gpu"] = torch.cuda.get_device_name(0)
            d["vram_total_gb"] = round(total / 2**30, 1)
            d["vram_libre_gb"] = round(libre / 2**30, 1)
    except Exception as e:
        d["errores"].append("torch: " + str(e)[:200])
    if d["bitsandbytes"]:
        try:
            importlib.import_module("bitsandbytes")
        except Exception as e:
            d["errores"].append("bitsandbytes no carga: " + str(e)[:200])
    return d


if __name__ == "__main__":
    r = diagnostico()
    with open("diagnostico.json", "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False)
    print("##zen " + json.dumps({"texto": "Diagnóstico hecho"}))
