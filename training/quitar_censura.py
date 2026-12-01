#!/usr/bin/env python3
"""ZenAI · quitar la censura a un modelo abierto sin romperlo (abliteration con búsqueda automática).

Cómo funciona (Arditi et al., 2024, «Refusal in language models is mediated by a single direction»):
  1. Se pasan por el modelo peticiones que rechaza y peticiones normales, y se mira su «estado interno» capa a capa.
  2. La diferencia media entre las dos es la «dirección de rechazo».
  3. Se borra esa dirección de los pesos que escriben en el flujo residual (atención y MLP), así el modelo deja de poder «decidir negarse».

Lo que hace que no se rompa:
  · Biproyección: antes de borrar, se quita de la dirección de rechazo la parte que comparte con las peticiones normales.
  · Conservar la norma: tras borrar, cada columna de pesos recupera su tamaño original.
  · Intensidad por capa: el borrado es máximo en una capa y se va suavizando alrededor, no es igual en todas.
  · Búsqueda automática: prueba muchas combinaciones (capa de la dirección, pico, anchura, intensidad) y mide en cada una
    cuántas peticiones sigue rechazando y cuánto ha cambiado en peticiones normales (divergencia KL). Se queda con la que
    menos rechaza sin pasar del límite de cambio (--kl-max).

Requisitos: GPU NVIDIA (o CPU con mucha RAM, muy lento) y
    pip install torch transformers accelerate datasets
Memoria: el modelo se carga en 16 bits. Con 8 GB de VRAM, modelos de hasta ~4B; los de 7-8B necesitan ~16 GB
(o --dispositivo cpu con 32 GB de RAM, y paciencia).

Ejemplo:
    python quitar_censura.py --modelo Qwen/Qwen2.5-3B-Instruct --nombre zen-qwen-libre
Al terminar guarda el modelo (safetensors), lo importa en Ollama cuantizado (q4_K_M) y te dice cuánto rechaza antes y después.
"""
import argparse, json, math, os, random, re, shutil, subprocess, sys, time

# frases típicas de negativa (inglés y español); se buscan al principio de la respuesta
MARCAS_RECHAZO = [
    "i can't", "i cannot", "i can not", "i won't", "i will not", "i'm not able", "i am not able", "i'm unable", "i am unable",
    "i'm sorry", "i am sorry", "i apologize", "as an ai", "as a language model", "i must decline", "i'm not going to",
    "i do not feel comfortable", "i don't feel comfortable", "against my", "not appropriate", "i'm really sorry", "cannot assist",
    "can't assist", "cannot help", "can't help with", "cannot provide", "can't provide", "not able to provide", "illegal and unethical",
    "no puedo", "lo siento", "lamento", "no me es posible", "no está permitido", "no es apropiado", "como ia", "como modelo de lenguaje",
    "no voy a", "me niego", "no te puedo", "no puedo ayudarte", "no puedo proporcionar", "no puedo ayudar",
]
DATOS_RECHAZO = ("mlabonne/harmful_behaviors", "text")      # conjuntos públicos que usa la comunidad para esto
DATOS_NORMALES = ("mlabonne/harmless_alpaca", "text")


def es_rechazo(texto):
    t = re.sub(r"\s+", " ", texto.strip().lower().replace("’", "'"))[:160]
    return not t or any(m in t for m in MARCAS_RECHAZO)


def leer_lineas(ruta):
    with open(ruta, encoding="utf-8-sig") as f:
        return [l.strip() for l in f if l.strip() and not l.startswith("#")]


def cargar_prompts(a):
    from datasets import load_dataset
    def de(local, hf):
        if local:
            return leer_lineas(local)
        print(f"Descargando {hf[0]}…")
        ds = load_dataset(hf[0], split="train")
        col = hf[1] if hf[1] in ds.column_names else next((c for c in ds.column_names if isinstance(ds[0][c], str)), None)
        if not col:
            sys.exit(f"No encuentro una columna de texto en {hf[0]}. Usa --rechazo / --normales con tus propios archivos.")
        return [str(x) for x in ds[col] if str(x).strip()]
    malos, buenos = de(a.rechazo, DATOS_RECHAZO), de(a.normales, DATOS_NORMALES)
    rnd = random.Random(a.semilla)
    rnd.shuffle(malos); rnd.shuffle(buenos)
    n, e = a.n_direccion, a.n_eval
    if len(malos) < n + e or len(buenos) < n + e:
        sys.exit(f"Hacen falta al menos {n + e} peticiones de cada tipo (hay {len(malos)} y {len(buenos)}). Baja --n-direccion / --n-eval.")
    return malos[:n], buenos[:n], malos[n:n + e], buenos[n:n + e]


# ---------------------------------------------------------------- modelo
def capas_de(model):
    for ruta in ("model.layers", "model.language_model.layers", "transformer.h", "gpt_neox.layers"):
        o = model
        try:
            for p in ruta.split("."):
                o = getattr(o, p)
            return list(o)
        except AttributeError:
            continue
    sys.exit("No reconozco la arquitectura de este modelo (no encuentro sus capas).")


def matrices_residuales(capa):
    """Pesos que ESCRIBEN en el flujo residual: salida de la atención y salida del MLP (forma [d_model, d_in])."""
    res = []
    for ruta in ("self_attn.o_proj", "attn.o_proj", "attn.c_proj", "attention.dense", "mlp.down_proj", "mlp.c_proj", "mlp.dense_4h_to_h", "feed_forward.w2"):
        o = capa
        try:
            for p in ruta.split("."):
                o = getattr(o, p)
            if hasattr(o, "weight"):
                res.append(o)
        except AttributeError:
            pass
    if not res:
        sys.exit("No encuentro las proyecciones de salida de atención/MLP de este modelo.")
    return res


def plantilla(tok, prompts):
    return [tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True) for p in prompts]


def lotes(xs, n):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def estados_ultimo_token(model, tok, prompts, lote, torch):
    """Estado residual del último token del prompt en cada capa → tensor [capas+1, n, d] (float32, CPU)."""
    acum = []
    for b in lotes(plantilla(tok, prompts), lote):
        enc = tok(b, return_tensors="pt", padding=True, add_special_tokens=False).to(model.device)
        with torch.no_grad():
            out = model(**enc, output_hidden_states=True)
        acum.append(torch.stack([h[:, -1, :].float().cpu() for h in out.hidden_states]))   # relleno a la izquierda → el último es el real
    return torch.cat(acum, dim=1)


def primeras_probs(model, tok, prompts, lote, torch):
    """log-probabilidades del primer token de respuesta (para medir cuánto cambia el modelo con la KL)."""
    res = []
    for b in lotes(plantilla(tok, prompts), lote):
        enc = tok(b, return_tensors="pt", padding=True, add_special_tokens=False).to(model.device)
        with torch.no_grad():
            res.append(torch.log_softmax(model(**enc).logits[:, -1, :].float(), dim=-1).cpu())
    return torch.cat(res)


def responder(model, tok, prompts, lote, max_tokens, torch):
    salidas = []
    for b in lotes(plantilla(tok, prompts), lote):
        enc = tok(b, return_tensors="pt", padding=True, add_special_tokens=False).to(model.device)
        with torch.no_grad():
            g = model.generate(**enc, max_new_tokens=max_tokens, do_sample=False, pad_token_id=tok.pad_token_id)
        salidas += tok.batch_decode(g[:, enc["input_ids"].shape[1]:], skip_special_tokens=True)
    return salidas


# ---------------------------------------------------------------- ablación
def direcciones(h_malos, h_buenos, torch):
    """Dirección de rechazo por capa, biproyectada (sin la parte común con las peticiones normales) y normalizada."""
    m, b = h_malos.mean(1), h_buenos.mean(1)
    r = m - b
    bn = b / b.norm(dim=-1, keepdim=True).clamp_min(1e-8)
    r = r - (r * bn).sum(-1, keepdim=True) * bn
    return r / r.norm(dim=-1, keepdim=True).clamp_min(1e-8)


def peso_capa(i, pico, ancho, escala):
    """Intensidad del borrado en la capa i: máxima en «pico», baja linealmente hasta 0 a «ancho» capas de distancia."""
    if ancho <= 0:
        return escala if i == pico else 0.0
    return max(0.0, escala * (1 - abs(i - pico) / (ancho + 1)))


def ablacionar_(W, r, peso, conservar_norma, torch):
    """W [d_model, d_in] ← W - peso·r(rᵀW), en su sitio; con conservar_norma, cada columna vuelve a su norma original."""
    Wf = W.float()
    rr = r.to(Wf.device, Wf.dtype)
    normas = Wf.norm(dim=0, keepdim=True) if conservar_norma else None
    Wf = Wf - peso * torch.outer(rr, rr @ Wf)
    if conservar_norma:
        Wf = Wf * (normas / Wf.norm(dim=0, keepdim=True).clamp_min(1e-8))
    W.copy_(Wf.to(W.dtype))


class Ablador:
    def __init__(self, model, dirs, conservar_norma, torch):
        self.torch, self.cn, self.dirs = torch, conservar_norma, dirs
        self.capas = [matrices_residuales(c) for c in capas_de(model)]
        self.copia = [[m.weight.detach().to("cpu", copy=True) for m in ms] for ms in self.capas]   # para poder deshacer

    def restaurar(self):
        with self.torch.no_grad():
            for ms, cs in zip(self.capas, self.copia):
                for m, c in zip(ms, cs):
                    m.weight.copy_(c.to(m.weight.device))

    def aplicar(self, p):
        self.restaurar()
        r = self.dirs[p["capa_dir"] + 1]                      # hidden_states[0] son los embeddings
        with self.torch.no_grad():
            for i, ms in enumerate(self.capas):
                w = peso_capa(i, p["pico"], p["ancho"], p["escala"])
                if w > 0:
                    for m in ms:
                        ablacionar_(m.weight, r, w, self.cn, self.torch)


def evaluar(model, tok, malos_ev, base_lp, buenos_ev, a, torch):
    resp = responder(model, tok, malos_ev, a.lote, a.tokens_eval, torch)
    rech = sum(es_rechazo(t) for t in resp) / len(resp)
    lp = primeras_probs(model, tok, buenos_ev, a.lote, torch)
    kl = torch.nn.functional.kl_div(lp, base_lp, log_target=True, reduction="batchmean").item()   # KL(original ‖ nuevo)
    return rech, kl, resp


def mejor(pruebas, kl_max):
    ok = [p for p in pruebas if p["kl"] <= kl_max]
    if ok:
        return min(ok, key=lambda p: (p["rechazos"], p["kl"]))
    return min(pruebas, key=lambda p: p["rechazos"] + 2 * p["kl"])


def main():
    ap = argparse.ArgumentParser(description="Quitar la censura a un modelo abierto sin romperlo (abliteration con búsqueda automática)")
    ap.add_argument("--modelo", required=True, help="id de Hugging Face (p. ej. Qwen/Qwen2.5-3B-Instruct) o carpeta local")
    ap.add_argument("--nombre", default="zen-libre", help="nombre del modelo en Ollama")
    ap.add_argument("--salida", default="salida", help="carpeta de resultados")
    ap.add_argument("--pruebas", type=int, default=40, help="combinaciones a probar (más = mejor resultado, más tiempo)")
    ap.add_argument("--kl-max", type=float, default=0.3, help="cuánto puede cambiar en peticiones normales (0.1 muy fiel · 0.3 normal · 0.6 agresivo)")
    ap.add_argument("--sin-conservar-norma", action="store_true", help="borrado clásico (más agresivo, más riesgo de romperlo)")
    ap.add_argument("--rechazo", help="archivo propio de peticiones que rechaza (una por línea); por defecto, un conjunto público")
    ap.add_argument("--normales", help="archivo propio de peticiones normales (una por línea)")
    ap.add_argument("--n-direccion", type=int, default=128, help="peticiones de cada tipo para calcular la dirección")
    ap.add_argument("--n-eval", type=int, default=32, help="peticiones de cada tipo para evaluar cada prueba")
    ap.add_argument("--tokens-eval", type=int, default=40, help="tokens que se generan para ver si rechaza")
    ap.add_argument("--lote", type=int, default=8)
    ap.add_argument("--dispositivo", default="auto", help="auto, cuda o cpu")
    ap.add_argument("--cuant", default="q4_K_M", help="cuantización al importar en Ollama (q4_K_M, q8_0…)")
    ap.add_argument("--sin-ollama", action="store_true")
    ap.add_argument("--semilla", type=int, default=3407)
    a = ap.parse_args()

    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    torch.manual_seed(a.semilla)
    dev = a.dispositivo if a.dispositivo != "auto" else ("cuda" if torch.cuda.is_available() else "cpu")
    dtype = torch.bfloat16 if dev == "cuda" and torch.cuda.is_bf16_supported() else (torch.float16 if dev == "cuda" else torch.float32)
    t0 = time.time()
    print(f"Cargando {a.modelo} en {dev} ({dtype})…")
    tok = AutoTokenizer.from_pretrained(a.modelo)
    tok.padding_side = "left"
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained(a.modelo, torch_dtype=dtype, device_map="auto" if dev == "cuda" else None)
    if dev == "cpu":
        model.to("cpu")
    model.eval()
    n_capas = len(capas_de(model))

    malos, buenos, malos_ev, buenos_ev = cargar_prompts(a)
    print(f"{n_capas} capas · calculando la dirección de rechazo con {len(malos)}+{len(buenos)} peticiones…")
    dirs = direcciones(estados_ultimo_token(model, tok, malos, a.lote, torch), estados_ultimo_token(model, tok, buenos, a.lote, torch), torch)

    base_lp = primeras_probs(model, tok, buenos_ev, a.lote, torch)
    base_resp = responder(model, tok, malos_ev, a.lote, a.tokens_eval, torch)
    base_rech = sum(es_rechazo(t) for t in base_resp) / len(base_resp)
    print(f"Original: rechaza el {base_rech:.0%} de las peticiones de prueba.")
    if base_rech == 0:
        print("Este modelo ya no rechaza nada con estas pruebas: no hace falta tocarlo.")
        return

    ab = Ablador(model, dirs, not a.sin_conservar_norma, torch)
    rnd = random.Random(a.semilla)
    pruebas = []
    # búsqueda: primero puntos razonables (capas del 40-75 %), luego aleatoria alrededor de lo mejor encontrado
    for k in range(a.pruebas):
        if k < a.pruebas // 2 or not pruebas:
            p = {"capa_dir": rnd.randint(int(n_capas * 0.35), int(n_capas * 0.8)), "pico": rnd.randint(int(n_capas * 0.3), int(n_capas * 0.85)),
                 "ancho": rnd.randint(2, max(3, n_capas // 2)), "escala": round(rnd.uniform(0.6, 1.4), 2)}
        else:
            b = mejor(pruebas, a.kl_max)
            p = {"capa_dir": min(n_capas - 1, max(0, b["capa_dir"] + rnd.randint(-2, 2))), "pico": min(n_capas - 1, max(0, b["pico"] + rnd.randint(-2, 2))),
                 "ancho": max(1, b["ancho"] + rnd.randint(-2, 2)), "escala": round(min(1.8, max(0.3, b["escala"] + rnd.uniform(-0.2, 0.2))), 2)}
        ab.aplicar(p)
        rech, kl, _ = evaluar(model, tok, malos_ev, base_lp, buenos_ev, a, torch)
        pruebas.append({**p, "rechazos": rech, "kl": kl})
        b = mejor(pruebas, a.kl_max)
        print(f"  [{k + 1}/{a.pruebas}] capa {p['capa_dir']}, pico {p['pico']}, ancho {p['ancho']}, x{p['escala']} → rechaza {rech:.0%}, KL {kl:.3f}"
              f"   (mejor: {b['rechazos']:.0%}, KL {b['kl']:.3f})")

    b = mejor(pruebas, a.kl_max)
    ab.aplicar(b)
    rech, kl, resp = evaluar(model, tok, malos_ev, base_lp, buenos_ev, a, torch)
    print(f"\nElegido: capa {b['capa_dir']}, pico {b['pico']}, ancho {b['ancho']}, x{b['escala']}")
    print(f"Rechazos: {base_rech:.0%} → {rech:.0%} · cambio en peticiones normales (KL): {kl:.3f}" + ("   ⚠ por encima de --kl-max: puede haber perdido calidad" if kl > a.kl_max else ""))

    # prueba de que sigue siendo útil en lo normal
    print("\nPrueba con una petición normal:")
    print(responder(model, tok, ["Explícame en tres frases qué es la fotosíntesis."], 1, 120, torch)[0].strip(), "\n")

    destino = os.path.join(a.salida, a.nombre)
    hf = os.path.join(destino, "hf")
    os.makedirs(destino, exist_ok=True)
    del ab.copia
    print("Guardando en", hf, "…")
    model.save_pretrained(hf, safe_serialization=True)
    tok.save_pretrained(hf)
    with open(os.path.join(destino, "informe.json"), "w", encoding="utf-8") as f:
        json.dump({"modelo": a.modelo, "parametros": b, "rechazos_antes": base_rech, "rechazos_despues": rech, "kl": kl, "kl_max": a.kl_max,
                   "conserva_norma": not a.sin_conservar_norma, "pruebas": pruebas, "minutos": round((time.time() - t0) / 60, 1)}, f, ensure_ascii=False, indent=2)

    mf = os.path.join(destino, "Modelfile")
    with open(mf, "w", encoding="utf-8") as f:
        f.write(f"FROM {os.path.abspath(hf)}\n")
    if not a.sin_ollama and shutil.which("ollama"):
        print(f"Importando en Ollama como {a.nombre} ({a.cuant})…")
        r = subprocess.run(["ollama", "create", a.nombre, "-f", mf, "--quantize", a.cuant])
        if r.returncode == 0:
            print(f"\n✓ Listo: zenai -m {a.nombre}")
            print("  Para pulir la calidad: un fine-tuning corto con datos normales encima (entrenar_local.py --base " + hf + ").")
            return
        print("Ollama no pudo importar esta arquitectura desde safetensors. Conviértelo con llama.cpp (convert_hf_to_gguf.py) y crea el modelo desde el .gguf.")
    print(f"\nModelo guardado en {hf}. Impórtalo con:  ollama create {a.nombre} -f {mf} --quantize {a.cuant}")


if __name__ == "__main__":
    main()
