#!/usr/bin/env python3
"""ZenAI · entrenar en tu propia GPU NVIDIA (LoRA / QLoRA con Unsloth) y dejar el modelo listo en Ollama.

Requisitos: GPU NVIDIA (8 GB bastan para modelos de hasta ~8B en 4 bits), drivers CUDA y:
    pip install unsloth

Modos:
    sft    preguntas y respuestas (JSONL user/assistant, messages, sharegpt o alpaca)       <- lo normal
    texto  documentos ({"text": ...} o un .txt/.md): estilo y vocabulario (preentrenamiento continuo)
    dpo    preferencias (prompt / chosen / rejected): pule cómo responde un modelo ya afinado
    orpo   preferencias sin modelo de referencia: SFT y preferencias a la vez, gasta menos memoria que DPO
    kto    respuestas sueltas marcadas como buenas o malas (prompt / completion / label)

Base: un modelo de Ollama de la tabla BASES (--base qwen2.5:3b) o cualquier repo de Hugging Face
o carpeta local (--hf org/modelo). En ese caso se usa la plantilla de chat del propio tokenizer.

Ejemplos:
    python entrenar_local.py --datos datos.train.jsonl --val datos.val.jsonl --base qwen2.5:3b --nombre zen-tienda --sistema "Eres el asistente de mi tienda."
    python entrenar_local.py --modo texto --datos corpus.jsonl --base qwen3:4b --nombre zen-manual --largo 4096
    python entrenar_local.py --modo dpo --datos constitucion.dpo.jsonl --desde-lora salida/zen-tienda/lora --base qwen2.5:3b --nombre zen-tienda-v2
    python entrenar_local.py --modo orpo --datos pares.jsonl --hf unsloth/Qwen3-8B --nombre zen-orpo --rango 32 --bits 4

Al terminar: fusiona el LoRA y crea el modelo en Ollama cuantizado (q4_K_M por defecto), sin compilar nada.

La parte de arriba de este archivo (datos, plantillas, cálculos) no importa torch: se puede probar sin GPU.
"""
import argparse, glob, json, math, os, random, re, shutil, subprocess, sys, time

# ---------- plantillas de chat ----------
# nombre de Unsloth (get_chat_template) → marcas del turno del usuario y del asistente (para entrenar solo con las respuestas)
# y si la plantilla admite un mensaje de sistema (si no, se junta con el primer mensaje del usuario)
CHATML = {"user": "<|im_start|>user\n", "asist": "<|im_start|>assistant\n", "sistema": True}
PLANTILLAS = {
    "llama-3.1": {"user": "<|start_header_id|>user<|end_header_id|>\n\n", "asist": "<|start_header_id|>assistant<|end_header_id|>\n\n", "sistema": True},
    "qwen-2.5": CHATML,
    "qwen-3": CHATML,
    "chatml": CHATML,
    "gemma2": {"user": "<start_of_turn>user\n", "asist": "<start_of_turn>model\n", "sistema": False},
    "gemma-3": {"user": "<start_of_turn>user\n", "asist": "<start_of_turn>model\n", "sistema": False},
    "mistral": {"user": "[INST]", "asist": "[/INST]", "sistema": False},
    "phi-3": {"user": "<|user|>\n", "asist": "<|assistant|>\n", "sistema": True},
    "phi-4": {"user": "<|im_start|>user<|im_sep|>", "asist": "<|im_start|>assistant<|im_sep|>", "sistema": True},
}

# modelo de Ollama → (repo de Hugging Face para Unsloth, plantilla, miles de millones de parámetros)
# La misma lista (con la arquitectura) está en app/zt-afinar-calc.js para estimar la memoria: si añades una, añádela allí.
BASES = {
    "llama3.2:1b": ("unsloth/Llama-3.2-1B-Instruct", "llama-3.1", 1.24),
    "llama3.2:3b": ("unsloth/Llama-3.2-3B-Instruct", "llama-3.1", 3.21),
    "llama3.1:8b": ("unsloth/Meta-Llama-3.1-8B-Instruct", "llama-3.1", 8.03),
    "llama3.3:70b": ("unsloth/Llama-3.3-70B-Instruct", "llama-3.1", 70.6),
    "qwen2.5:0.5b": ("unsloth/Qwen2.5-0.5B-Instruct", "qwen-2.5", 0.49),
    "qwen2.5:1.5b": ("unsloth/Qwen2.5-1.5B-Instruct", "qwen-2.5", 1.54),
    "qwen2.5:3b": ("unsloth/Qwen2.5-3B-Instruct", "qwen-2.5", 3.09),
    "qwen2.5:7b": ("unsloth/Qwen2.5-7B-Instruct", "qwen-2.5", 7.62),
    "qwen2.5:14b": ("unsloth/Qwen2.5-14B-Instruct", "qwen-2.5", 14.7),
    "qwen2.5:32b": ("unsloth/Qwen2.5-32B-Instruct", "qwen-2.5", 32.8),
    "qwen2.5-coder:1.5b": ("unsloth/Qwen2.5-Coder-1.5B-Instruct", "qwen-2.5", 1.54),
    "qwen2.5-coder:3b": ("unsloth/Qwen2.5-Coder-3B-Instruct", "qwen-2.5", 3.09),
    "qwen2.5-coder:7b": ("unsloth/Qwen2.5-Coder-7B-Instruct", "qwen-2.5", 7.62),
    "qwen2.5-coder:14b": ("unsloth/Qwen2.5-Coder-14B-Instruct", "qwen-2.5", 14.7),
    "qwen2.5-coder:32b": ("unsloth/Qwen2.5-Coder-32B-Instruct", "qwen-2.5", 32.8),
    "qwen3:0.6b": ("unsloth/Qwen3-0.6B", "qwen-3", 0.6),
    "qwen3:1.7b": ("unsloth/Qwen3-1.7B", "qwen-3", 1.7),
    "qwen3:4b": ("unsloth/Qwen3-4B", "qwen-3", 4.0),
    "qwen3:8b": ("unsloth/Qwen3-8B", "qwen-3", 8.2),
    "qwen3:14b": ("unsloth/Qwen3-14B", "qwen-3", 14.8),
    "qwen3:32b": ("unsloth/Qwen3-32B", "qwen-3", 32.8),
    "gemma2:2b": ("unsloth/gemma-2-2b-it", "gemma2", 2.6),
    "gemma2:9b": ("unsloth/gemma-2-9b-it", "gemma2", 9.2),
    "gemma2:27b": ("unsloth/gemma-2-27b-it", "gemma2", 27.2),
    "gemma3:1b": ("unsloth/gemma-3-1b-it", "gemma-3", 1.0),
    "gemma3:4b": ("unsloth/gemma-3-4b-it", "gemma-3", 4.3),
    "gemma3:12b": ("unsloth/gemma-3-12b-it", "gemma-3", 12.2),
    "gemma3:27b": ("unsloth/gemma-3-27b-it", "gemma-3", 27.4),
    "mistral:7b": ("unsloth/mistral-7b-instruct-v0.3", "mistral", 7.25),
    "mistral-nemo:12b": ("unsloth/Mistral-Nemo-Instruct-2407", "mistral", 12.2),
    "phi3.5:3.8b": ("unsloth/Phi-3.5-mini-instruct", "phi-3", 3.82),
    "phi4-mini:3.8b": ("unsloth/Phi-4-mini-instruct", "phi-4", 3.84),
    "phi4:14b": ("unsloth/phi-4", "phi-4", 14.7),
}
# lo que Ollama baja con «:latest» o sin tamaño
ALIAS = {"llama3.2": "llama3.2:3b", "llama3.1": "llama3.1:8b", "llama3.3": "llama3.3:70b", "qwen2.5": "qwen2.5:7b", "qwen2.5-coder": "qwen2.5-coder:7b",
         "qwen3": "qwen3:8b", "gemma2": "gemma2:9b", "gemma3": "gemma3:4b", "mistral": "mistral:7b", "mistral-nemo": "mistral-nemo:12b",
         "phi3.5": "phi3.5:3.8b", "phi4-mini": "phi4-mini:3.8b", "phi4": "phi4:14b"}
ROLES = {"system": "system", "user": "user", "human": "user", "usuario": "user", "assistant": "assistant", "gpt": "assistant", "model": "assistant", "bot": "assistant", "asistente": "assistant"}
MODOS = ("sft", "texto", "dpo", "orpo", "kto")
# valores por defecto de cada modo: épocas, learning rate, beta
POR_MODO = {
    "sft": {"epocas": 2, "lr": 2e-4},
    "texto": {"epocas": 1, "lr": 1e-4},
    "dpo": {"epocas": 1, "lr": 5e-6, "beta": 0.1},
    "orpo": {"epocas": 1, "lr": 8e-6, "beta": 0.1},
    "kto": {"epocas": 1, "lr": 5e-6, "beta": 0.1},
}
MODULOS = {"q": "q_proj", "k": "k_proj", "v": "v_proj", "o": "o_proj", "gate": "gate_proj", "up": "up_proj", "down": "down_proj"}
CUANT = {"q4_k_m": "q4_K_M", "q4_k_s": "q4_K_S", "q5_k_m": "q5_K_M", "q6_k": "q6_K", "q8_0": "q8_0", "f16": None}
FASES = {"Cargando modelo": (0.0, 0.06), "Preparando datos": (0.06, 0.08), "Entrenando": (0.08, 0.9), "Fusionando": (0.9, 0.95), "Creando en Ollama": (0.95, 1.0)}


# ---------- elegir el modelo base ----------
def normalizar_tag(tag):
    """«qwen2.5:3b-instruct-q4_K_M» → «qwen2.5:3b»; «qwen3» o «qwen3:latest» → «qwen3:8b». None si no está en la tabla."""
    t = str(tag or "").strip().lower()
    if t.startswith("hf.co/") or t.startswith("huggingface.co/"):
        return None
    if t in BASES:
        return t
    nombre, _, tam = t.partition(":")
    if not tam or tam == "latest":
        return ALIAS.get(nombre)
    tam = tam.split("-")[0]
    k = nombre + ":" + tam
    return k if k in BASES else None


def plantilla_por_nombre(repo):
    """Adivina la plantilla de Unsloth por el nombre del repo (solo modelos instruct conocidos)."""
    r = str(repo or "").lower()
    for patron, p in ((r"qwen3", "qwen-3"), (r"qwen2\.5|qwen2", "qwen-2.5"), (r"llama-?3", "llama-3.1"), (r"gemma-?3", "gemma-3"), (r"gemma-?2", "gemma2"),
                      (r"phi-?4", "phi-4"), (r"phi-?3", "phi-3"), (r"mistral|ministral", "mistral")):
        if re.search(patron, r):
            return p
    return None


def resolver_base(base=None, hf=None):
    """→ {hf, plantilla (o None: la del tokenizer), ollama (tag conocido o None), params}."""
    if hf:
        for tag, (repo, pl, params) in BASES.items():
            if repo.lower() == str(hf).lower():
                return {"hf": repo, "plantilla": pl, "ollama": tag, "params": params}
        # carpetas locales y repos que no son «instruct» conocidos: plantilla del tokenizer
        es_instruct = re.search(r"instruct|-it\b|-it-|chat|qwen3|phi-4", str(hf).lower())
        return {"hf": hf, "plantilla": plantilla_por_nombre(hf) if es_instruct and not os.path.isdir(hf) else None, "ollama": None, "params": None}
    tag = normalizar_tag(base)
    if tag:
        repo, pl, params = BASES[tag]
        return {"hf": repo, "plantilla": pl, "ollama": tag, "params": params}
    if base and "/" in str(base):   # compatibilidad: --base org/modelo
        return resolver_base(hf=base)
    raise ValueError(f"No conozco el modelo {base}. Usa uno de la lista ({', '.join(BASES)}) o pon el repo de Hugging Face con --hf.")


def marcas_de(render):
    """Saca las marcas de usuario y asistente de una plantilla cualquiera.
    render(mensajes, generar) → texto con la plantilla aplicada. Devuelve (marca_user, marca_asist) o (None, None)."""
    U1, A1, U2, A2 = "ZZU1ZZ", "ZZA1ZZ", "ZZU2ZZ", "ZZA2ZZ"
    try:
        dos = render([{"role": "user", "content": U1}, {"role": "assistant", "content": A1}, {"role": "user", "content": U2}, {"role": "assistant", "content": A2}], False)
        uno = render([{"role": "user", "content": U1}], False)
        gen = render([{"role": "user", "content": U1}], True)
    except Exception:
        return None, None
    if not all(x in dos for x in (U1, A1, U2, A2)) or not gen.startswith(uno):
        return None, None

    def sufijo(a, b):
        n = 0
        while n < min(len(a), len(b)) and a[-1 - n] == b[-1 - n]:
            n += 1
        return a[len(a) - n:] if n else ""
    antes_u1 = dos[:dos.index(U1)]
    entre_a1_u2 = dos[dos.index(A1) + len(A1):dos.index(U2)]
    entre_u1_a1 = dos[dos.index(U1) + len(U1):dos.index(A1)]
    entre_u2_a2 = dos[dos.index(U2) + len(U2):dos.index(A2)]
    def al_inicio(m):   # «|><|start_header_id|>user» → «<|start_header_id|>user»: que empiece en una marca entera
        if m and m[0] not in "<[" and re.search(r"[<\[]", m):
            return m[re.search(r"[<\[]", m).start():]
        return m
    m_user = al_inicio(sufijo(antes_u1, entre_a1_u2))
    m_asist = al_inicio(sufijo(sufijo(entre_u1_a1, entre_u2_a2), gen[len(uno):]))
    if len(m_user.strip()) < 3 or len(m_asist.strip()) < 3:
        return None, None
    return m_user, m_asist


# ---------- datos ----------
def leer_jsonl(ruta):
    with open(ruta, encoding="utf-8-sig") as f:
        txt = f.read().strip()
    if ruta.lower().endswith((".txt", ".md")):
        return [{"text": txt}] if txt else []
    if txt.startswith("["):
        return json.loads(txt)
    filas = []
    for i, l in enumerate(txt.splitlines(), 1):
        l = l.strip()
        if not l:
            continue
        try:
            filas.append(json.loads(l))
        except json.JSONDecodeError:
            raise ValueError(f"{ruta}, línea {i}: JSON no válido")
    return filas


def a_mensajes(o):
    """Cualquier formato habitual → lista de mensajes (igual que app/datasets.js)."""
    lista = o.get("messages") or o.get("conversations") or o.get("conversation")
    if isinstance(lista, list):
        msgs = [{"role": ROLES[str(m.get("role") or m.get("from")).lower()], "content": str(m.get("content", m.get("value", "")))} for m in lista]
    elif "user" in o or "assistant" in o:
        msgs = [{"role": "user", "content": str(o.get("user", ""))}, {"role": "assistant", "content": str(o.get("assistant", ""))}]
    elif "instruction" in o or "output" in o:
        msgs = [{"role": "user", "content": "\n\n".join(x for x in [str(o.get("instruction", "")), str(o.get("input", ""))] if x.strip())}, {"role": "assistant", "content": str(o.get("output", ""))}]
    elif "prompt" in o and ("completion" in o or "response" in o):
        msgs = [{"role": "user", "content": str(o["prompt"])}, {"role": "assistant", "content": str(o.get("completion", o.get("response", "")))}]
    elif "question" in o or "pregunta" in o:
        msgs = [{"role": "user", "content": str(o.get("question", o.get("pregunta", "")))}, {"role": "assistant", "content": str(o.get("answer", o.get("respuesta", "")))}]
    else:
        raise ValueError("formato desconocido")
    if o.get("system") and not any(m["role"] == "system" for m in msgs):
        msgs.insert(0, {"role": "system", "content": o["system"]})
    if not msgs or msgs[-1]["role"] != "assistant":
        raise ValueError("el último mensaje debe ser del asistente")
    return msgs


def con_sistema(msgs, sistema):
    if not sistema:
        return msgs
    return [{"role": "system", "content": sistema}] + [m for m in msgs if m["role"] != "system"]


def ajustar_sistema(msgs, admite=True):
    """Gemma y Mistral no tienen turno de sistema: se pone delante del primer mensaje del usuario."""
    if admite:
        return msgs
    sis = "\n\n".join(m["content"] for m in msgs if m["role"] == "system" and m["content"].strip())
    resto = [dict(m) for m in msgs if m["role"] != "system"]
    if sis:
        for m in resto:
            if m["role"] == "user":
                m["content"] = sis + "\n\n" + m["content"]
                break
    return resto


def preparar_sft(filas, sistema="", admite_sistema=True):
    """→ (lista de conversaciones, cuántas filas no valían)."""
    ej, malos = [], 0
    for o in filas:
        try:
            ej.append(ajustar_sistema(con_sistema(a_mensajes(o), sistema), admite_sistema))
        except (ValueError, KeyError, TypeError, AttributeError):
            malos += 1
    return ej, malos


def _ultimo(x):
    if isinstance(x, list):
        x = [m for m in x if isinstance(m, dict) and m.get("role", "assistant") == "assistant"] or x
        x = x[-1]
    if isinstance(x, dict):
        x = x.get("content", "")
    return str(x if x is not None else "")


def _prompt(o, sistema, admite):
    p = o.get("prompt", o.get("instruction", o.get("pregunta", o.get("question"))))
    if p is None:
        raise KeyError("prompt")
    msgs = [dict(m) for m in p] if isinstance(p, list) else [{"role": "user", "content": str(p)}]
    if not any(m.get("role") == "user" for m in msgs):
        raise ValueError("el prompt no tiene mensaje del usuario")
    return ajustar_sistema(con_sistema(msgs, sistema), admite)


def preparar_preferencias(filas, sistema="", admite_sistema=True):
    """DPO / ORPO: {prompt, chosen, rejected} (o elegida / rechazada) → [{prompt: [mensajes], chosen, rejected}], malos."""
    ej, malos = [], 0
    for o in filas:
        try:
            ch = _ultimo(o["chosen"] if "chosen" in o else o["elegida"])
            rj = _ultimo(o["rejected"] if "rejected" in o else o["rechazada"])
            if not ch.strip() or not rj.strip() or ch.strip() == rj.strip():
                raise ValueError("pareja vacía o igual")
            ej.append({"prompt": _prompt(o, sistema, admite_sistema), "chosen": ch, "rejected": rj})
        except (ValueError, KeyError, TypeError, AttributeError):
            malos += 1
    return ej, malos


def preparar_kto(filas, sistema="", admite_sistema=True):
    """KTO: {prompt, completion, label} y, si vienen parejas, cada una da un ejemplo bueno y uno malo."""
    ej, malos = [], 0
    for o in filas:
        try:
            prompt = _prompt(o, sistema, admite_sistema)
            if "chosen" in o or "elegida" in o:
                for k, bueno in (("chosen", True), ("elegida", True), ("rejected", False), ("rechazada", False)):
                    if k in o and _ultimo(o[k]).strip():
                        ej.append({"prompt": prompt, "completion": _ultimo(o[k]), "label": bueno})
                continue
            comp = _ultimo(o.get("completion", o.get("response", o.get("respuesta"))))
            lab = o.get("label", o.get("buena", o.get("etiqueta")))
            if isinstance(lab, str):
                lab = lab.strip().lower() in ("true", "1", "si", "sí", "buena", "bien", "yes")
            if not comp.strip() or lab is None:
                raise ValueError("falta la respuesta o la etiqueta")
            ej.append({"prompt": prompt, "completion": comp, "label": bool(lab)})
        except (ValueError, KeyError, TypeError, AttributeError):
            malos += 1
    return ej, malos


def pesos_kto(buenos, malos):
    """Pesos para equilibrar ejemplos buenos y malos (TRL recomienda que buenos·peso_b / malos·peso_m quede entre 1 y 4/3)."""
    if not buenos or not malos:
        return 1.0, 1.0
    if buenos >= malos:
        return 1.0, round(min(4.0, buenos / malos), 3)
    return round(min(4.0, malos / buenos), 3), 1.0


def trocear(texto, max_chars=6000):
    """Corta un documento largo en trozos por párrafos (sin pasarse de max_chars salvo un párrafo enorme, que se corta a lo bruto)."""
    trozos, act = [], ""
    for p in re.split(r"\n\s*\n", str(texto)):
        p = p.strip()
        if not p:
            continue
        while len(p) > max_chars:
            if act:
                trozos.append(act)
                act = ""
            trozos.append(p[:max_chars])
            p = p[max_chars:]
        if act and len(act) + 2 + len(p) > max_chars:
            trozos.append(act)
            act = p
        else:
            act = (act + "\n\n" + p) if act else p
    if act:
        trozos.append(act)
    return trozos


def preparar_textos(filas, largo_tokens=2048):
    """Modo texto: {"text"} / {"texto"} / {"content"} → trozos de ~largo tokens (≈3,5 caracteres por token)."""
    max_chars = max(500, int(largo_tokens * 3.5))
    out = []
    for o in filas:
        t = o if isinstance(o, str) else (o.get("text") or o.get("texto") or o.get("content") or "")
        if str(t).strip():
            out.extend(trocear(t, max_chars))
    return out


def dividir(lista, pct=10, semilla=3407, minimo=30):
    """Separa un trozo para validar (solo si hay al menos «minimo» ejemplos). → (entreno, valida)."""
    lista = list(lista)
    if len(lista) < minimo or pct <= 0:
        return lista, []
    random.Random(semilla).shuffle(lista)
    n = max(1, round(len(lista) * min(50, pct) / 100))
    return lista[n:], lista[:n]


# ---------- opciones y cálculos ----------
def modulos_lora(s):
    """«q,k,v,o» o «todos» → nombres de capas de PEFT."""
    s = str(s or "todos").strip().lower()
    if s in ("todos", "all", "todo", ""):
        return list(MODULOS.values())
    out = []
    for x in re.split(r"[,\s]+", s):
        if not x:
            continue
        x = x.replace("_proj", "")
        if x not in MODULOS:
            raise ValueError(f"Módulo desconocido: {x}. Usa q, k, v, o, gate, up, down o «todos».")
        if MODULOS[x] not in out:
            out.append(MODULOS[x])
    return out


def calcular_pasos(n, lote=2, acumular=4, epocas=1.0, pasos_max=0, gpus=1):
    """Pasos de optimización que hará el entrenador."""
    if pasos_max and pasos_max > 0:
        return int(pasos_max)
    por_epoca = max(1, math.ceil(n / max(1, lote * gpus)) // max(1, acumular))
    return max(1, math.ceil(por_epoca * epocas))


def cada_por_defecto(total):
    """Guardar un punto de control ~5 veces por entrenamiento (para poder reanudar), nunca más a menudo que cada 25 pasos."""
    return max(25, math.ceil(total / 5))


def cuant_ollama(c):
    c = str(c or "q4_k_m").lower()
    if c not in CUANT:
        raise ValueError(f"Cuantización desconocida: {c}. Usa {', '.join(CUANT)}.")
    return CUANT[c]


def resolver_opciones(a, n_train=0, hay_val=False):
    """Completa lo que no se ha dado con valores sensatos para el modo y avisa de combinaciones que no van.
    a: namespace o dict con las opciones. → (dict de opciones, lista de avisos)."""
    o = dict(vars(a) if not isinstance(a, dict) else a)
    avisos = []
    modo = o.get("modo") or "sft"
    if modo not in MODOS:
        raise ValueError(f"Modo desconocido: {modo}")
    d = POR_MODO[modo]
    o["modo"] = modo
    o["epocas"] = o.get("epocas") or d["epocas"]
    o["lr"] = o.get("lr") or d["lr"]
    o["beta"] = o.get("beta") or d.get("beta")
    o["rango"] = int(o.get("rango") or 16)
    o["alpha"] = int(o.get("alpha") or o["rango"])
    o["lote"] = int(o.get("lote") or 2)
    if modo == "kto" and o["lote"] < 2:
        avisos.append("KTO necesita al menos 2 ejemplos por lote: lo subo a 2.")
        o["lote"] = 2
    o["acumular"] = int(o.get("acumular") or max(1, 8 // o["lote"]))
    o["largo"] = int(o.get("largo") or 2048)
    o["bits"] = int(o.get("bits") or 4)
    if o["bits"] not in (4, 8, 16):
        raise ValueError("--bits debe ser 4, 8 o 16.")
    o["modulos_lista"] = modulos_lora(o.get("modulos"))
    if o.get("empaquetar") is None:
        o["empaquetar"] = modo == "texto"
    if o.get("solo_respuestas") is None:
        o["solo_respuestas"] = modo == "sft"
    if modo != "sft" and o["solo_respuestas"] and modo != "texto":
        o["solo_respuestas"] = False
    if modo == "texto" and o["solo_respuestas"]:
        avisos.append("En modo texto no hay respuestas: se entrena con todo el texto.")
        o["solo_respuestas"] = False
    if modo == "sft" and o["empaquetar"] and o["solo_respuestas"]:
        avisos.append("Empaquetar y entrenar solo con las respuestas no van bien juntos: quito el empaquetado.")
        o["empaquetar"] = False
    if modo in ("dpo", "orpo", "kto") and o["empaquetar"]:
        avisos.append("Con preferencias no se empaqueta.")
        o["empaquetar"] = False
    if (o.get("neftune") or 0) > 0 and modo != "sft":
        avisos.append("NEFTune solo se usa en modo sft.")
        o["neftune"] = 0
    if (o.get("dropout") or 0) > 0:
        avisos.append("Con dropout > 0 Unsloth no usa su camino rápido: irá algo más lento.")
    total = calcular_pasos(n_train, o["lote"], o["acumular"], o["epocas"], o.get("pasos_max") or 0) if n_train else 0
    o["pasos_total"] = total
    parar = int(o.get("parar_si_no_mejora") or 0)
    eval_cada = int(o.get("eval_cada") or 0)
    if parar and not hay_val:
        avisos.append("Para parar si no mejora hace falta un conjunto de validación: lo desactivo.")
        parar = 0
    if hay_val and (parar or eval_cada) and not eval_cada:
        eval_cada = max(10, math.ceil(total / 10)) if total else 50
    o["parar_si_no_mejora"], o["eval_cada"] = parar, eval_cada
    g = o.get("guardar_cada")
    g = cada_por_defecto(total or 100) if g is None else int(g)
    if parar:   # el «mejor modelo» exige guardar justo cuando se evalúa
        g = eval_cada
    o["guardar_cada"] = g
    cuant_ollama(o.get("cuant"))
    return o, avisos


def fmt_num(x, dec=3):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "-"
    return f"{x:.{dec}f}".replace(".", ",")


def fmt_tiempo(seg):
    if seg is None or seg < 0:
        return ""
    seg = int(seg)
    if seg < 60:
        return f"{seg} s"
    if seg < 3600:
        return f"{seg // 60} min"
    return f"{seg // 3600} h {seg % 3600 // 60:02d} min"


def tiempo_restante(t0, paso0, paso, total, ahora):
    """Segundos que quedan según el ritmo desde que empezó a entrenar (None al principio)."""
    hechos = paso - paso0
    if hechos < 2 or total <= paso:
        return None if total > paso else 0
    return (ahora - t0) / hechos * (total - paso)


def texto_progreso(paso, total, perdida=None, val=None, lr=None, restante=None):
    partes = [f"Paso {paso}/{total}"]
    if perdida is not None:
        partes.append("pérdida " + fmt_num(perdida))
    if val is not None:
        partes.append("validación " + fmt_num(val))
    if lr is not None:
        partes.append(f"lr {lr:.1e}")
    if restante:
        partes.append("quedan " + fmt_tiempo(restante))
    return " · ".join(partes)


def resumir_historial(h, n=40):
    """Deja como mucho n puntos repartidos (siempre el primero y el último)."""
    if len(h) <= n:
        return list(h)
    idx = sorted({round(i * (len(h) - 1) / (n - 1)) for i in range(n)})
    return [h[i] for i in idx]


def ultimo_checkpoint(carpeta):
    """Carpeta de un checkpoint o carpeta con checkpoint-N → el más reciente (o None)."""
    if not carpeta or not os.path.isdir(carpeta):
        return None
    if os.path.exists(os.path.join(carpeta, "trainer_state.json")):
        return carpeta
    cps = []
    for d in glob.glob(os.path.join(carpeta, "checkpoint-*")):
        m = re.search(r"checkpoint-(\d+)$", d)
        if m and os.path.isdir(d):
            cps.append((int(m.group(1)), d))
    if not cps:
        for sub in ("pasos",):
            r = ultimo_checkpoint(os.path.join(carpeta, sub)) if os.path.isdir(os.path.join(carpeta, sub)) else None
            if r:
                return r
        return None
    return max(cps)[1]


def config_de(clase, kw):
    """Crea la configuración de TRL con las claves que entienda esta versión (TRL ha renombrado varias). → (config, ignoradas)."""
    import dataclasses, inspect
    try:
        campos = {f.name for f in dataclasses.fields(clase)}
    except TypeError:
        campos = set(inspect.signature(clase).parameters)
    otros = {"max_seq_length": "max_length", "max_length": "max_seq_length", "eval_strategy": "evaluation_strategy", "evaluation_strategy": "eval_strategy"}
    usar, ignoradas = {}, []
    for k, v in kw.items():
        if k in campos:
            usar[k] = v
        elif otros.get(k) in campos and otros[k] not in kw:
            usar[otros[k]] = v
        else:
            ignoradas.append(k)
    return clase(**usar), ignoradas


# ---------- salida: texto para personas o líneas ##zen para la app ----------
class Salida:
    def __init__(self, zen=False):
        self.zen, self.fase_act = zen, None

    def _zen(self, **o):
        print("##zen " + json.dumps(o, ensure_ascii=False), flush=True)

    def fase(self, nombre):
        self.fase_act = nombre
        if self.zen:
            self._zen(fase=nombre, progreso=FASES.get(nombre, (0, 0))[0])
        else:
            print(f"\n> {nombre}", flush=True)

    def avance(self, frac, texto=""):
        """frac: 0..1 dentro de la fase actual."""
        a, b = FASES.get(self.fase_act, (0, 1))
        if self.zen:
            self._zen(progreso=round(a + (b - a) * max(0.0, min(1.0, frac)), 4), texto=texto)
        elif texto:
            print(texto, flush=True)

    def resultado(self, r):
        if self.zen:
            self._zen(resultado=r)
        print("Resultado: " + json.dumps({k: v for k, v in r.items() if k != "historial"}, ensure_ascii=False), flush=True)


# ---------- argumentos ----------
def crear_parser():
    B = argparse.BooleanOptionalAction
    ap = argparse.ArgumentParser(description="Entrenar un modelo para ZenAI en tu GPU NVIDIA")
    g = ap.add_argument_group("datos y modelo")
    g.add_argument("--datos", required=True, help="JSONL de entrenamiento (o .txt/.md en modo texto)")
    g.add_argument("--val", help="JSONL de validación. Si no se da, se separa un 10 %% (si hay 30 ejemplos o más)")
    g.add_argument("--pct-val", type=float, default=10, help="porcentaje para validar si no hay --val")
    g.add_argument("--modo", choices=MODOS, default="sft")
    g.add_argument("--base", default="qwen2.5:3b", help="modelo de Ollama (" + ", ".join(BASES) + ")")
    g.add_argument("--hf", help="repo de Hugging Face o carpeta local (en lugar de --base); usa la plantilla de chat de su tokenizer")
    g.add_argument("--nombre", default="zen-mio", help="nombre del modelo en Ollama")
    g.add_argument("--sistema", default="", help="prompt de sistema: el MISMO que usarás con el modelo")
    g.add_argument("--desde-lora", help="carpeta de un LoRA anterior para seguir entrenando (p. ej. DPO tras SFT)")
    g = ap.add_argument_group("LoRA")
    g.add_argument("--rango", type=int, default=16, help="rango r del LoRA (8-16 normal, 32-64 para aprender más)")
    g.add_argument("--alpha", type=int, help="lora_alpha (por defecto igual al rango)")
    g.add_argument("--dropout", type=float, default=0.0, help="lora_dropout (0 es lo más rápido con Unsloth)")
    g.add_argument("--modulos", default="todos", help="capas: q,k,v,o,gate,up,down o «todos»")
    g.add_argument("--rslora", action="store_true", help="rank-stabilized LoRA (ayuda con rangos altos)")
    g.add_argument("--bits", type=int, choices=[4, 8, 16], default=4, help="4 = QLoRA (poca memoria), 8, 16 = LoRA (más fiel, más memoria)")
    g.add_argument("--checkpointing", choices=["unsloth", "si", "no"], default="unsloth", help="gradient checkpointing (unsloth: menos memoria)")
    g = ap.add_argument_group("entrenamiento")
    g.add_argument("--lr", type=float, help="learning rate (sft 2e-4 · texto 1e-4 · dpo 5e-6 · orpo 8e-6 · kto 5e-6)")
    g.add_argument("--epocas", type=float, help="pasadas por los datos (sft 2 · el resto 1)")
    g.add_argument("--pasos-max", type=int, default=0, help="parar tras N pasos (0 = según las épocas)")
    g.add_argument("--lote", type=int, default=2, help="ejemplos por paso en la GPU (bájalo si te quedas sin VRAM)")
    g.add_argument("--acumular", type=int, help="acumulación de gradiente (lote efectivo = lote × acumular; por defecto 8 // lote)")
    g.add_argument("--largo", type=int, default=2048, help="tokens por ejemplo (documentos largos: 4096-8192; gasta más VRAM)")
    g.add_argument("--calentamiento", type=float, default=0.05, help="warmup: fracción (<1) o número de pasos")
    g.add_argument("--programa", choices=["linear", "cosine", "constant"], default="cosine", help="cómo baja el learning rate")
    g.add_argument("--peso-decay", type=float, default=0.01, help="weight decay")
    g.add_argument("--optim", choices=["adamw_8bit", "paged_adamw_8bit", "adamw_torch"], default="adamw_8bit")
    g.add_argument("--empaquetar", action=B, default=None, help="packing: junta ejemplos cortos (por defecto solo en modo texto)")
    g.add_argument("--solo-respuestas", action=B, default=None, help="aprender solo de las respuestas del asistente (por defecto sí en sft)")
    g.add_argument("--neftune", type=float, default=0, help="ruido NEFTune (5 es un buen valor; 0 = no)")
    g.add_argument("--beta", type=float, help="fuerza de las preferencias en dpo/orpo/kto (0,1 por defecto)")
    g.add_argument("--semilla", type=int, default=3407)
    g.add_argument("--eval-cada", type=int, default=0, help="evaluar con la validación cada N pasos (0 = al final de cada época)")
    g.add_argument("--guardar-cada", type=int, help="punto de control cada N pasos (0 = nunca; por defecto ~5 por entrenamiento)")
    g.add_argument("--reanudar", nargs="?", const="auto", help="seguir desde el último punto de control (o desde la carpeta indicada)")
    g.add_argument("--parar-si-no-mejora", type=int, default=0, help="parar si la validación no mejora en N evaluaciones seguidas")
    g = ap.add_argument_group("salida")
    g.add_argument("--cuant", default="q4_k_m", type=str.lower, choices=list(CUANT), help="cuantización: q4_k_m rápido y ligero, q8_0 más fiel")
    g.add_argument("--salida", default="salida", help="carpeta de resultados")
    g.add_argument("--solo-lora", action="store_true", help="guardar solo el adaptador (sin fusionar ni crear el modelo)")
    g.add_argument("--sin-ollama", action="store_true", help="no crear el modelo en Ollama al terminar")
    g.add_argument("--guardar-lora", action=B, default=True, help="conservar la carpeta del LoRA tras fusionar (--no-guardar-lora para ahorrar disco)")
    g.add_argument("--gguf", action="store_true", help="exportar también un .gguf (compila llama.cpp la primera vez)")
    g.add_argument("--metricas", help="archivo JSONL donde ir apuntando pérdidas (por defecto <salida>/<nombre>/metricas.jsonl)")
    g.add_argument("--zen", action="store_true", help="progreso en líneas ##zen (lo usa la app)")
    return ap


# ---------- entrenamiento (aquí sí hace falta la GPU) ----------
def crear_trainer(clase, tokenizer, **kw):
    """TRL cambió «tokenizer» por «processing_class»: probamos las dos."""
    try:
        return clase(processing_class=tokenizer, **kw)
    except TypeError as e:
        if "processing_class" not in str(e):
            raise
        return clase(tokenizer=tokenizer, **kw)


def importar_trl(nombre):
    """ORPO y KTO se han movido a trl.experimental en versiones recientes."""
    import importlib
    for mod in ("trl", f"trl.experimental.{nombre.lower()}", "trl.experimental"):
        try:
            m = importlib.import_module(mod)
            return getattr(m, nombre + "Config"), getattr(m, nombre + "Trainer")
        except (ImportError, AttributeError):
            continue
    raise ImportError(f"Esta versión de TRL no tiene {nombre}. Actualízala:  pip install -U trl")


def main(argv=None):
    a = crear_parser().parse_args(argv)
    sal = Salida(a.zen)
    try:
        base = resolver_base(a.base if not a.hf else None, a.hf)
    except ValueError as e:
        sys.exit(str(e))
    destino = os.path.join(a.salida, a.nombre)
    os.makedirs(destino, exist_ok=True)
    metricas = a.metricas or os.path.join(destino, "metricas.jsonl")

    sal.fase("Cargando modelo")
    import torch
    if not torch.cuda.is_available():
        sys.exit("No hay GPU NVIDIA con CUDA. Usa el cuaderno de Google Colab (training/ZenAI_finetune.ipynb).")
    from unsloth import FastLanguageModel, is_bfloat16_supported
    from unsloth.chat_templates import get_chat_template, train_on_responses_only
    from datasets import Dataset
    from transformers import TrainerCallback

    gpu = torch.cuda.get_device_properties(0)
    print(f"GPU: {gpu.name} · {gpu.total_memory / 1024**3:.1f} GB · base {base['hf']} · modo {a.modo} · {a.bits} bits")
    t_ini = time.time()
    carga = dict(model_name=a.desde_lora or base["hf"], max_seq_length=a.largo, dtype=None, load_in_4bit=a.bits == 4)
    if a.bits == 8:
        carga["load_in_8bit"] = True
    try:
        model, tokenizer = FastLanguageModel.from_pretrained(**carga)
    except TypeError:
        if a.bits != 8:
            raise
        print("Aviso: esta versión de Unsloth no carga en 8 bits; uso 16 bits.")
        carga.pop("load_in_8bit")
        model, tokenizer = FastLanguageModel.from_pretrained(**carga)
    sal.avance(0.7, "Modelo cargado")

    # plantilla de chat y marcas para entrenar solo con las respuestas
    pl = base["plantilla"]
    info_pl = PLANTILLAS.get(pl) if pl else None
    if pl:
        try:
            tokenizer = get_chat_template(tokenizer, chat_template=pl)
        except Exception as e:   # nombre de plantilla que esta versión de Unsloth no tiene: la del tokenizer
            print(f"Aviso: Unsloth no tiene la plantilla {pl} ({e}); uso la del tokenizer.")
            pl, info_pl = None, None
    if not getattr(tokenizer, "chat_template", None):
        if a.modo != "texto":
            print("Aviso: el modelo no trae plantilla de chat; uso ChatML.")
        tokenizer = get_chat_template(tokenizer, chat_template="chatml")
        info_pl = CHATML
    render = lambda m, g: tokenizer.apply_chat_template(m, tokenize=False, add_generation_prompt=g)
    if info_pl:
        m_user, m_asist, admite = info_pl["user"], info_pl["asist"], info_pl["sistema"]
    else:
        m_user, m_asist = marcas_de(render)
        try:
            render([{"role": "system", "content": "S"}, {"role": "user", "content": "U"}], True)
            admite = True
        except Exception:
            admite = False
    eos = tokenizer.eos_token or ""

    # ---------- datos ----------
    sal.fase("Preparando datos")
    try:
        filas = leer_jsonl(a.datos)
        filas_val = leer_jsonl(a.val) if a.val else None
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    if a.modo == "texto":
        entreno = preparar_textos(filas, a.largo)
        valida = preparar_textos(filas_val, a.largo) if filas_val is not None else []
        if filas_val is None:
            entreno, valida = dividir(entreno, a.pct_val, a.semilla)
        malos = 0
    else:
        prep = {"sft": preparar_sft, "dpo": preparar_preferencias, "orpo": preparar_preferencias, "kto": preparar_kto}[a.modo]
        entreno, malos = prep(filas, a.sistema, admite)
        valida = prep(filas_val, a.sistema, admite)[0] if filas_val is not None else []
        if filas_val is None:
            entreno, valida = dividir(entreno, a.pct_val, a.semilla)
    if malos:
        print(f"Aviso: {malos} ejemplos con formato no válido se han omitido (revisa con «zenai datos validar»).")
    if not entreno:
        sys.exit("No hay ejemplos válidos para el modo " + a.modo + ".")
    o, avisos = resolver_opciones(a, len(entreno), bool(valida))
    for x in avisos:
        print("Aviso:", x)
    if a.modo == "sft" and o["solo_respuestas"] and not (m_user and m_asist):
        print("Aviso: no reconozco las marcas de la plantilla; entreno con todo el texto de cada conversación.")
        o["solo_respuestas"] = False
    print(f"{len(entreno)} ejemplos para entrenar · {len(valida)} para validar · {o['pasos_total']} pasos · lr {o['lr']} · r {o['rango']} · alpha {o['alpha']} · largo {o['largo']}")
    if len(entreno) < 50 and a.modo == "sft":
        print("Aviso: con menos de ~100 ejemplos el fine-tuning aporta poco; mira «zenai datos generar».")

    # ---------- LoRA ----------
    if not a.desde_lora:
        gc = {"unsloth": "unsloth", "si": True, "no": False}[a.checkpointing]
        model = FastLanguageModel.get_peft_model(
            model, r=o["rango"], lora_alpha=o["alpha"], lora_dropout=a.dropout, bias="none",
            target_modules=o["modulos_lista"], use_gradient_checkpointing=gc,
            random_state=a.semilla, use_rslora=a.rslora)
    sal.avance(0.5)

    def a_texto(m):
        return render(m, False)

    def a_prompt(m):
        return render(m, True)

    bf16 = is_bfloat16_supported()
    salida_pasos = os.path.join(destino, "pasos")
    hay_val = bool(valida)
    comunes = dict(
        per_device_train_batch_size=o["lote"], gradient_accumulation_steps=o["acumular"], num_train_epochs=o["epocas"],
        max_steps=a.pasos_max if a.pasos_max and a.pasos_max > 0 else -1,
        learning_rate=o["lr"], lr_scheduler_type=a.programa, weight_decay=a.peso_decay, optim=a.optim,
        logging_steps=max(1, min(10, o["pasos_total"] // 50 or 1)),
        fp16=not bf16, bf16=bf16, seed=a.semilla, output_dir=salida_pasos, report_to="none",
        save_strategy="steps" if o["guardar_cada"] > 0 else "no", save_total_limit=2,
        per_device_eval_batch_size=o["lote"],
        eval_strategy=("steps" if o["eval_cada"] else "epoch") if hay_val else "no",
        **({"dataset_num_proc": 1} if os.name == "nt" else {}))   # en Windows, varios procesos al preparar los datos se cuelgan
    if a.calentamiento >= 1:
        comunes["warmup_steps"] = int(a.calentamiento)
    else:
        comunes["warmup_ratio"] = a.calentamiento
    if o["guardar_cada"] > 0:
        comunes["save_steps"] = o["guardar_cada"]
    if o["eval_cada"] and hay_val:
        comunes["eval_steps"] = o["eval_cada"]
    callbacks = []
    if o["parar_si_no_mejora"]:
        from transformers import EarlyStoppingCallback
        comunes.update(load_best_model_at_end=True, metric_for_best_model="eval_loss", greater_is_better=False)
        callbacks.append(EarlyStoppingCallback(early_stopping_patience=o["parar_si_no_mejora"]))

    def con_config(clase, **extra):
        cfg, ign = config_de(clase, {**comunes, **extra})
        if ign:
            print("(esta versión de TRL no usa: " + ", ".join(ign) + ")")
        return cfg

    if a.modo in ("dpo", "orpo", "kto"):
        try:
            from unsloth import PatchDPOTrainer
            PatchDPOTrainer()
        except ImportError:
            pass
        quitar_bos = lambda s: s[len(tokenizer.bos_token):] if tokenizer.bos_token and s.startswith(tokenizer.bos_token) else s
        if a.modo == "kto":
            Conf, Trainer = importar_trl("KTO")
            fila = lambda e: {"prompt": quitar_bos(a_prompt(e["prompt"])), "completion": e["completion"] + eos, "label": e["label"]}
            ds = [fila(e) for e in entreno]
            pb = sum(1 for e in ds if e["label"])
            wd, wu = pesos_kto(pb, len(ds) - pb)
            print(f"{pb} respuestas buenas y {len(ds) - pb} malas (pesos {wd} / {wu})")
            extra = dict(beta=o["beta"], desirable_weight=wd, undesirable_weight=wu)
        else:
            Conf, Trainer = importar_trl("DPO" if a.modo == "dpo" else "ORPO")
            fila = lambda e: {"prompt": quitar_bos(a_prompt(e["prompt"])), "chosen": e["chosen"] + eos, "rejected": e["rejected"] + eos}
            ds = [fila(e) for e in entreno]
            extra = dict(beta=o["beta"])
        args = con_config(Conf, max_length=o["largo"], max_prompt_length=o["largo"] // 2, **extra)
        kw = dict(model=model, args=args, train_dataset=Dataset.from_list(ds),
                  eval_dataset=Dataset.from_list([fila(e) for e in valida]) if hay_val else None, callbacks=callbacks or None)
        if a.modo != "orpo":
            kw["ref_model"] = None   # con LoRA la referencia es el mismo modelo sin el adaptador
        trainer = crear_trainer(Trainer, tokenizer, **kw)
    else:
        from trl import SFTConfig, SFTTrainer
        if a.modo == "texto":
            fx = lambda t: {"text": t + eos}
        else:
            fx = lambda m: {"text": a_texto(m)}
        extra = dict(dataset_text_field="text", max_seq_length=o["largo"], packing=bool(o["empaquetar"]))
        if a.neftune and a.modo == "sft":
            extra["neftune_noise_alpha"] = a.neftune
        trainer = crear_trainer(SFTTrainer, tokenizer, model=model, train_dataset=Dataset.from_list([fx(x) for x in entreno]),
                                eval_dataset=Dataset.from_list([fx(x) for x in valida]) if hay_val else None,
                                args=con_config(SFTConfig, **extra), callbacks=callbacks or None)
        if o["solo_respuestas"]:
            # aprende solo de las respuestas del asistente (no de las preguntas ni del sistema)
            trainer = train_on_responses_only(trainer, instruction_part=m_user, response_part=m_asist)

    # ---------- progreso ----------
    historial = []
    ult = {"perdida": None, "val": None, "lr": None}

    class Progreso(TrainerCallback):
        def on_train_begin(self, args, state, control, **kw):
            self.t0, self.p0, self.ult_emit = time.time(), state.global_step, 0

        def emitir(self, state, forzar=False):
            ahora = time.time()
            if not forzar and ahora - self.ult_emit < 2:
                return
            self.ult_emit = ahora
            total = state.max_steps or o["pasos_total"] or 1
            resto = tiempo_restante(self.t0, self.p0, state.global_step, total, ahora)
            sal.avance(state.global_step / total, texto_progreso(state.global_step, total, ult["perdida"], ult["val"], ult["lr"], resto))

        def on_step_end(self, args, state, control, **kw):
            self.emitir(state)

        def on_log(self, args, state, control, logs=None, **kw):
            logs = logs or {}
            p = {"paso": state.global_step}
            if "loss" in logs:
                ult["perdida"] = p["perdida"] = round(float(logs["loss"]), 4)
            if "eval_loss" in logs:
                ult["val"] = p["val"] = round(float(logs["eval_loss"]), 4)
            if "learning_rate" in logs:
                ult["lr"] = p["lr"] = float(logs["learning_rate"])
            for k in ("rewards/accuracies", "eval_rewards/accuracies", "rewards/margins"):
                if k in logs:
                    p[k.replace("/", "_")] = round(float(logs[k]), 4)
            if len(p) > 1:
                historial.append(p)
                try:
                    with open(metricas, "a", encoding="utf-8") as f:
                        f.write(json.dumps(p) + "\n")
                except OSError:
                    pass
                self.emitir(state, forzar="eval_loss" in logs)

    trainer.add_callback(Progreso())

    reanudar = None
    if a.reanudar:
        reanudar = ultimo_checkpoint(salida_pasos if a.reanudar == "auto" else a.reanudar)
        print(f"Sigo desde {reanudar}" if reanudar else "Aviso: no encuentro puntos de control para reanudar; empiezo de cero.")

    sal.fase("Entrenando")
    torch.cuda.reset_peak_memory_stats()
    stats = trainer.train(resume_from_checkpoint=reanudar)
    perdida = stats.metrics.get("train_loss")
    val_final = None
    if hay_val:
        try:
            val_final = trainer.evaluate().get("eval_loss")
        except Exception as e:
            print("Aviso: no pude evaluar al final:", e)
    vram = torch.cuda.max_memory_reserved() / 1024**3
    print(f"Entrenado en {stats.metrics.get('train_runtime', 0) / 60:.1f} min · pérdida {fmt_num(perdida)} · validación {fmt_num(val_final)} · VRAM máx. {vram:.1f} GB")

    # ---------- prueba rápida ----------
    prueba = ""
    try:
        FastLanguageModel.for_inference(model)
        if a.modo != "texto":
            m = ajustar_sistema(con_sistema([{"role": "user", "content": "Hola, ¿qué puedes hacer por mí?"}], a.sistema), admite)
            ids = tokenizer.apply_chat_template(m, add_generation_prompt=True, return_tensors="pt").to("cuda")
            gen = model.generate(input_ids=ids, max_new_tokens=120, temperature=0.7, do_sample=True)
            prueba = tokenizer.decode(gen[0][ids.shape[1]:], skip_special_tokens=True).strip()
            print("\nPrueba ->", prueba, "\n")
    except Exception as e:
        print("Aviso: la prueba rápida falló:", e)

    res = {"modo": a.modo, "base": base["ollama"] or base["hf"], "perdida": perdida, "perdida_val": val_final, "pasos": int(stats.global_step),
           "minutos": round((time.time() - t_ini) / 60, 1), "vram_max_gb": round(vram, 1), "modelo": None, "prueba": prueba[:400],
           "historial": resumir_historial(historial), "lora": None, "gguf": None}

    # ---------- guardar y exportar ----------
    lora = os.path.join(destino, "lora")
    model.save_pretrained(lora)
    tokenizer.save_pretrained(lora)
    res["lora"] = os.path.abspath(lora)
    with open(os.path.join(destino, "zenai.json"), "w", encoding="utf-8") as f:
        json.dump({"base": a.base if not a.hf else None, "hf": base["hf"], "sistema": a.sistema, "modo": a.modo, "largo": o["largo"],
                   "rango": o["rango"], "alpha": o["alpha"], "bits": o["bits"]}, f, ensure_ascii=False, indent=2)
    print("LoRA guardado en", lora, "(sirve para seguir entrenando o cambiar la cuantización)")
    if a.solo_lora:
        sal.resultado(res)
        return

    cq = cuant_ollama(a.cuant)
    ollama = (os.environ.get("OLLAMA_BIN") or shutil.which("ollama")) if not a.sin_ollama else None   # ZenAI pasa la ruta de su Ollama
    fus = os.path.join(destino, "fusionado")
    sal.fase("Fusionando")
    print("Fusionando el LoRA con el modelo base…")
    model.save_pretrained_merged(fus, tokenizer, save_method="merged_16bit")

    def modelfile(desde):
        mf = os.path.join(destino, "Modelfile")
        with open(mf, "w", encoding="utf-8") as f:
            f.write(f"FROM {os.path.abspath(desde)}\n")
            if a.sistema:
                f.write('SYSTEM """' + a.sistema.replace('"""', '"') + '"""\n')
            f.write("PARAMETER temperature 0.7\n")
        return mf

    def crear(mf, cuantizar):
        if not ollama:
            return False
        r = subprocess.run([ollama, "create", a.nombre, "-f", mf] + (["--quantize", cq] if cuantizar and cq else []))
        return r.returncode == 0

    def exportar_gguf():
        sal.fase("Fusionando")
        print("Exportando a GGUF (la primera vez compila llama.cpp; necesita cmake y un compilador)…")
        gdir = os.path.join(destino, "gguf")
        model.save_pretrained_gguf(gdir, tokenizer, quantization_method=a.cuant)
        ggufs = sorted(glob.glob(os.path.join(gdir, "*.gguf")) + glob.glob(gdir + "*.gguf"), key=os.path.getsize)
        if not ggufs:
            return None
        g = ggufs[-1] if a.cuant == "f16" else next((x for x in ggufs if a.cuant.lower() in x.lower()), ggufs[0])
        res["gguf"] = os.path.abspath(g)
        return g

    creado = False
    if ollama:
        sal.fase("Creando en Ollama")
        creado = crear(modelfile(fus), True)
        if not creado:
            print("Ollama no pudo importar el modelo fusionado; pruebo con GGUF…")
            g = exportar_gguf()
            sal.fase("Creando en Ollama")
            creado = bool(g) and crear(modelfile(g), False)
    if a.gguf and not res["gguf"]:
        exportar_gguf()
    if creado:
        res["modelo"] = a.nombre
        print(f"\nModelo {a.nombre} listo ({cq or 'f16'}). Úsalo con:  zenai -m {a.nombre}")
        print(f"  Mídelo:  zenai datos evaluar <val.jsonl> -m {a.nombre} --contra {base['ollama'] or a.base} --juez <modelo grande>")
        if not a.guardar_lora:
            shutil.rmtree(lora, ignore_errors=True)
            res["lora"] = None
    elif not ollama:
        print(f"\nModelo fusionado en {fus}. Impórtalo con:  ollama create {a.nombre} -f {modelfile(fus)}" + (f" --quantize {cq}" if cq else ""))
    else:
        sal.resultado(res)
        sys.exit("No se pudo crear el modelo en Ollama. Prueba a mano:  ollama create " + a.nombre + " -f " + os.path.join(destino, "Modelfile"))
    sal.avance(1.0, "Listo")
    sal.resultado(res)


if __name__ == "__main__":
    main()
