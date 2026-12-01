#!/usr/bin/env python3
"""ZenAI · entrenar en tu propia GPU NVIDIA (LoRA / QLoRA con Unsloth) y dejar el modelo listo en Ollama.

Requisitos: GPU NVIDIA (8 GB bastan para modelos de hasta ~8B), drivers CUDA y:
    pip install unsloth

Modos:
    sft    preguntas y respuestas (JSONL user/assistant, messages, sharegpt o alpaca)       ← lo normal
    texto  documentos largos ({"text": ...}, de «zenai datos texto»): estilo y vocabulario
    dpo    preferencias (prompt / chosen / rejected, de «zenai datos constitucion»)

Ejemplos:
    python entrenar_local.py --datos datos.train.jsonl --val datos.val.jsonl --base qwen2.5:3b --nombre zen-tienda --sistema "Eres el asistente de mi tienda."
    python entrenar_local.py --modo texto --datos corpus.jsonl --base qwen2.5:3b --nombre zen-manual --largo 4096
    python entrenar_local.py --modo dpo --datos constitucion.dpo.jsonl --desde-lora salida/zen-tienda/lora --base qwen2.5:3b --nombre zen-tienda-v2

Al terminar: fusiona el LoRA y crea el modelo en Ollama cuantizado (q4_K_M: rápido y ligero), sin compilar nada.
"""
import argparse, glob, json, os, random, shutil, subprocess, sys

# modelo de Ollama → (modelo de Hugging Face para Unsloth, plantilla de chat, marca del usuario, marca del asistente)
LLAMA = ("llama-3.1", "<|start_header_id|>user<|end_header_id|>\n\n", "<|start_header_id|>assistant<|end_header_id|>\n\n")
QWEN = ("qwen-2.5", "<|im_start|>user\n", "<|im_start|>assistant\n")
BASES = {
    "llama3.2:1b": ("unsloth/Llama-3.2-1B-Instruct",) + LLAMA,
    "llama3.2:3b": ("unsloth/Llama-3.2-3B-Instruct",) + LLAMA,
    "llama3.1:8b": ("unsloth/Meta-Llama-3.1-8B-Instruct",) + LLAMA,
    "qwen2.5:0.5b": ("unsloth/Qwen2.5-0.5B-Instruct",) + QWEN,
    "qwen2.5:1.5b": ("unsloth/Qwen2.5-1.5B-Instruct",) + QWEN,
    "qwen2.5:3b": ("unsloth/Qwen2.5-3B-Instruct",) + QWEN,
    "qwen2.5:7b": ("unsloth/Qwen2.5-7B-Instruct",) + QWEN,
    "qwen2.5-coder:7b": ("unsloth/Qwen2.5-Coder-7B-Instruct",) + QWEN,
}
ROLES = {"system": "system", "user": "user", "human": "user", "usuario": "user", "assistant": "assistant", "gpt": "assistant", "model": "assistant", "bot": "assistant", "asistente": "assistant"}


def leer_jsonl(ruta):
    with open(ruta, encoding="utf-8-sig") as f:
        txt = f.read().strip()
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
            sys.exit(f"{ruta}, línea {i}: JSON no válido")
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
    else:
        raise ValueError("formato desconocido")
    if o.get("system") and not any(m["role"] == "system" for m in msgs):
        msgs.insert(0, {"role": "system", "content": o["system"]})
    if msgs[-1]["role"] != "assistant":
        raise ValueError("el último mensaje debe ser del asistente")
    return msgs


def con_sistema(msgs, sistema):
    if not sistema:
        return msgs
    return [{"role": "system", "content": sistema}] + [m for m in msgs if m["role"] != "system"]


def crear_trainer(clase, tokenizer, **kw):
    """TRL cambió «tokenizer» por «processing_class»: probamos las dos."""
    try:
        return clase(processing_class=tokenizer, **kw)
    except TypeError:
        return clase(tokenizer=tokenizer, **kw)


def main():
    ap = argparse.ArgumentParser(description="Entrenar un modelo para ZenAI en tu GPU NVIDIA")
    ap.add_argument("--datos", required=True, help="JSONL de entrenamiento")
    ap.add_argument("--val", help="JSONL de validación (de «zenai datos dividir»). Si no se da, se separa un 10 %% (modo sft)")
    ap.add_argument("--modo", choices=["sft", "texto", "dpo"], default="sft")
    ap.add_argument("--base", default="qwen2.5:3b", help="modelo de Ollama (" + ", ".join(BASES) + ") o id de Hugging Face")
    ap.add_argument("--nombre", default="zen-mio", help="nombre del modelo en Ollama")
    ap.add_argument("--sistema", default="", help="prompt de sistema: el MISMO que usarás con el modelo")
    ap.add_argument("--epocas", type=float, help="pasadas por los datos (sft 2 · texto 1 · dpo 1)")
    ap.add_argument("--largo", type=int, default=2048, help="tokens por ejemplo (documentos largos: 4096-8192; gasta más VRAM)")
    ap.add_argument("--rango", type=int, default=16, help="rango del LoRA (16 normal, 32-64 para aprender más)")
    ap.add_argument("--lr", type=float, help="learning rate (sft 2e-4 · texto 1e-4 · dpo 5e-6)")
    ap.add_argument("--lote", type=int, default=2, help="ejemplos por paso en la GPU (bájalo si te quedas sin VRAM)")
    ap.add_argument("--cuant", default="q4_k_m", choices=["q4_k_m", "q5_k_m", "q8_0", "f16"], help="cuantización: q4_k_m rápido y ligero, q8_0 más fiel")
    ap.add_argument("--desde-lora", help="carpeta de un LoRA anterior para seguir entrenando (p. ej. DPO tras SFT)")
    ap.add_argument("--salida", default="salida", help="carpeta de resultados")
    ap.add_argument("--solo-lora", action="store_true", help="guardar solo el adaptador (sin fusionar ni crear el modelo)")
    ap.add_argument("--sin-ollama", action="store_true", help="no crear el modelo en Ollama al terminar")
    ap.add_argument("--semilla", type=int, default=3407)
    a = ap.parse_args()

    import torch
    if not torch.cuda.is_available():
        sys.exit("No hay GPU NVIDIA con CUDA. Usa el cuaderno de Google Colab (training/ZenAI_finetune.ipynb).")
    from unsloth import FastLanguageModel, is_bfloat16_supported
    from unsloth.chat_templates import get_chat_template, train_on_responses_only
    from datasets import Dataset

    hf, plantilla, marca_user, marca_asist = BASES.get(a.base, (a.base, None, None, None))
    if plantilla is None and a.modo != "texto":
        print(f"Aviso: no conozco la plantilla de chat de {a.base}; uso la del propio tokenizer y entreno sobre todo el texto.")
    epocas = a.epocas or {"sft": 2, "texto": 1, "dpo": 1}[a.modo]
    lr = a.lr or {"sft": 2e-4, "texto": 1e-4, "dpo": 5e-6}[a.modo]
    destino = os.path.join(a.salida, a.nombre)
    os.makedirs(destino, exist_ok=True)
    gpu = torch.cuda.get_device_properties(0)
    print(f"GPU: {gpu.name} · {gpu.total_memory / 1024**3:.1f} GB · base {hf} · modo {a.modo} · {epocas} épocas · lr {lr} · largo {a.largo}")

    # ---------- modelo (4 bits) + LoRA ----------
    model, tokenizer = FastLanguageModel.from_pretrained(model_name=a.desde_lora or hf, max_seq_length=a.largo, load_in_4bit=True)
    if not a.desde_lora:
        model = FastLanguageModel.get_peft_model(
            model, r=a.rango, lora_alpha=a.rango, lora_dropout=0,
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
            use_gradient_checkpointing="unsloth",   # recalcula en vez de guardar: permite contextos largos con poca VRAM
            random_state=a.semilla)
    if plantilla:
        tokenizer = get_chat_template(tokenizer, chat_template=plantilla)
    eos = tokenizer.eos_token or ""
    filas = leer_jsonl(a.datos)
    comunes = dict(per_device_train_batch_size=a.lote, gradient_accumulation_steps=max(1, 8 // a.lote), num_train_epochs=epocas,
                   learning_rate=lr, warmup_ratio=0.05, lr_scheduler_type="cosine", weight_decay=0.01, logging_steps=5,
                   optim="adamw_8bit", fp16=not is_bfloat16_supported(), bf16=is_bfloat16_supported(),
                   seed=a.semilla, output_dir=os.path.join(destino, "pasos"), save_strategy="no", report_to="none",
                   **({"dataset_num_proc": 1} if os.name == "nt" else {}))   # en Windows, varios procesos al preparar los datos se cuelgan

    if a.modo == "dpo":
        from unsloth import PatchDPOTrainer
        PatchDPOTrainer()
        from trl import DPOConfig, DPOTrainer
        ej = []
        for o in filas:
            prompt = con_sistema(o["prompt"] if isinstance(o["prompt"], list) else [{"role": "user", "content": o["prompt"]}], a.sistema)
            elegido = o["chosen"][-1]["content"] if isinstance(o["chosen"], list) else o["chosen"]
            rechazado = o["rejected"][-1]["content"] if isinstance(o["rejected"], list) else o["rejected"]
            ej.append({"prompt": tokenizer.apply_chat_template(prompt, tokenize=False, add_generation_prompt=True), "chosen": elegido + eos, "rejected": rechazado + eos})
        print(f"{len(ej)} pares de preferencias")
        trainer = crear_trainer(DPOTrainer, tokenizer, model=model, ref_model=None, train_dataset=Dataset.from_list(ej),
                                args=DPOConfig(beta=0.1, max_length=a.largo, max_prompt_length=a.largo // 2, **comunes))
    else:
        from trl import SFTConfig, SFTTrainer
        if a.modo == "texto":
            textos = [{"text": str(o.get("text") or o.get("texto") or "") + eos} for o in filas if (o.get("text") or o.get("texto"))]
            entreno, valida = textos, []
            print(f"{len(textos)} fragmentos de texto")
        else:
            ej, malos = [], 0
            for o in filas:
                try:
                    ej.append(con_sistema(a_mensajes(o), a.sistema))
                except (ValueError, KeyError):
                    malos += 1
            if malos:
                print(f"Aviso: {malos} ejemplos con formato no válido se han omitido (revisa con «zenai datos validar»).")
            if a.val:
                val = [con_sistema(a_mensajes(o), a.sistema) for o in leer_jsonl(a.val)]
            else:
                random.Random(a.semilla).shuffle(ej)
                n = len(ej) // 10 if len(ej) >= 30 else 0
                val, ej = ej[:n], ej[n:]
            fmt = lambda m: {"text": tokenizer.apply_chat_template(m, tokenize=False, add_generation_prompt=False)}
            entreno, valida = [fmt(m) for m in ej], [fmt(m) for m in val]
            print(f"{len(entreno)} ejemplos para entrenar · {len(valida)} para validar")
            if len(entreno) < 50:
                print("Aviso: con menos de ~100 ejemplos el fine-tuning aporta poco; mira «zenai datos generar».")
        trainer = crear_trainer(SFTTrainer, tokenizer, model=model, train_dataset=Dataset.from_list(entreno),
                                eval_dataset=Dataset.from_list(valida) if valida else None,
                                args=SFTConfig(dataset_text_field="text", max_seq_length=a.largo,
                                               packing=a.modo == "texto",   # junta fragmentos cortos: entrena más rápido
                                               eval_strategy="epoch" if valida else "no", per_device_eval_batch_size=a.lote, **comunes))
        if a.modo == "sft" and marca_user:
            # aprende solo de las respuestas del asistente (no de las preguntas ni del sistema)
            trainer = train_on_responses_only(trainer, instruction_part=marca_user, response_part=marca_asist)

    stats = trainer.train()
    print(f"Entrenado en {stats.metrics.get('train_runtime', 0) / 60:.1f} min · pérdida final {stats.metrics.get('train_loss', float('nan')):.3f}")
    if a.modo != "dpo" and trainer.eval_dataset is not None:
        print("Validación:", {k: round(v, 4) for k, v in trainer.evaluate().items() if isinstance(v, float)})

    # ---------- prueba rápida ----------
    FastLanguageModel.for_inference(model)
    if a.modo != "texto":
        prueba = con_sistema([{"role": "user", "content": "Hola, ¿qué puedes hacer por mí?"}], a.sistema)
        ids = tokenizer.apply_chat_template(prueba, add_generation_prompt=True, return_tensors="pt").to("cuda")
        sal = model.generate(input_ids=ids, max_new_tokens=120, temperature=0.7, do_sample=True)
        print("\nPrueba →", tokenizer.decode(sal[0][ids.shape[1]:], skip_special_tokens=True), "\n")

    # ---------- guardar y exportar ----------
    lora = os.path.join(destino, "lora")
    model.save_pretrained(lora)
    tokenizer.save_pretrained(lora)
    with open(os.path.join(destino, "zenai.json"), "w", encoding="utf-8") as f:
        json.dump({"base": a.base, "hf": hf, "sistema": a.sistema, "modo": a.modo, "largo": a.largo}, f, ensure_ascii=False, indent=2)
    print("LoRA guardado en", lora, "(guárdalo: sirve para seguir entrenando o cambiar la cuantización)")
    if a.solo_lora:
        return

    # 1) modelo fusionado en 16 bits → Ollama lo cuantiza al importarlo (no hace falta compilar llama.cpp)
    cuant_ollama = {"q4_k_m": "q4_K_M", "q5_k_m": "q5_K_M", "q8_0": "q8_0", "f16": None}[a.cuant]
    ollama = (os.environ.get("OLLAMA_BIN") or shutil.which("ollama")) if not a.sin_ollama else None   # ZenAI pasa la ruta de su Ollama
    fus = os.path.join(destino, "fusionado")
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
        r = subprocess.run([ollama, "create", a.nombre, "-f", mf] + (["--quantize", cuant_ollama] if cuantizar and cuant_ollama else []))
        return r.returncode == 0

    if crear(modelfile(fus), True):
        print(f"\n✓ Modelo {a.nombre} listo ({cuant_ollama or 'f16'}). Úsalo con:  zenai -m {a.nombre}")
        print(f"  Mídelo:  zenai datos evaluar <val.jsonl> -m {a.nombre} --contra {a.base} --juez <modelo grande>")
        return
    if not ollama:
        print(f"\nModelo fusionado en {fus}. Impórtalo con:  ollama create {a.nombre} -f {os.path.join(destino, 'Modelfile')}" + (f" --quantize {cuant_ollama}" if cuant_ollama else ""))
        return

    # 2) plan B: GGUF con llama.cpp (Unsloth lo compila; necesita cmake y un compilador)
    print("Ollama no pudo importar el modelo fusionado; pruebo exportando a GGUF (la primera vez compila llama.cpp)…")
    gdir = os.path.join(destino, "gguf")
    model.save_pretrained_gguf(gdir, tokenizer, quantization_method=a.cuant)
    ggufs = sorted(glob.glob(os.path.join(gdir, "*.gguf")) + glob.glob(gdir + "*.gguf"), key=os.path.getsize)
    if not ggufs:
        sys.exit("No encontré el .gguf exportado en " + gdir)
    gguf = ggufs[-1] if a.cuant == "f16" else next((g for g in ggufs if a.cuant.lower() in g.lower()), ggufs[0])
    if crear(modelfile(gguf), False):
        print(f"\n✓ Modelo {a.nombre} listo. Úsalo con:  zenai -m {a.nombre}")
        return
    sys.exit("No se pudo crear el modelo en Ollama. Prueba a mano:  ollama create " + a.nombre + " -f " + os.path.join(destino, "Modelfile"))

if __name__ == "__main__":
    main()
