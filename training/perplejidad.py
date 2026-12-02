#!/usr/bin/env python3
"""Perplejidad de uno o varios modelos (repo de Hugging Face o carpeta local) sobre un texto.

La usa ZenAI (Entrenar > Evaluar > Perplejidad): python perplejidad.py --config config.json
config = {"modelos": [...], "texto": ruta, "ventana": 1024, "paso": 512, "max_tokens": 50000,
          "cuatro_bits": false, "salida": ruta_resultado_json}

Cuanto más baja, mejor predice el modelo ese texto. Sirve sobre todo para comparar un modelo
antes y después de un preentrenamiento continuo con textos del mismo tipo. Como cada modelo
trocea el texto a su manera, también se da «bits por byte», que sí se puede comparar entre
modelos con tokenizadores distintos.

Las funciones de cálculo (ventanas, perplejidad, bits_por_byte) no importan torch: se pueden
probar sin GPU ni librerías.
"""
import argparse
import json
import math
import sys
import time


def zen(**k):
    print('##zen ' + json.dumps(k, ensure_ascii=False), flush=True)


def ventanas(n, ventana, paso):
    """Ventana deslizante sobre n tokens -> [(inicio, fin, nuevos)].

    'nuevos' son los tokens del final de la ventana que se puntúan en ella (los anteriores ya
    se puntuaron en otra ventana y aquí solo sirven de contexto). Cada token se puntúa una vez.
    """
    if n <= 0:
        return []
    paso = max(1, min(paso, ventana))
    res, previo, inicio = [], 0, 0
    while True:
        fin = min(inicio + ventana, n)
        res.append((inicio, fin, fin - previo))
        previo = fin
        if fin >= n:
            return res
        inicio += paso


def perplejidad(nll_total, n_tokens):
    return math.exp(nll_total / n_tokens) if n_tokens else float('nan')


def bits_por_byte(nll_total, n_bytes):
    return nll_total / (math.log(2) * n_bytes) if n_bytes else float('nan')


def dispositivo():
    import torch
    if torch.cuda.is_available():
        return 'cuda'
    if getattr(torch.backends, 'mps', None) and torch.backends.mps.is_available():
        return 'mps'
    return 'cpu'


def cargar(ruta, cuatro_bits):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    dev = dispositivo()
    tok = AutoTokenizer.from_pretrained(ruta)
    kw = {}
    if dev == 'cuda':
        kw['device_map'] = 'auto'
        kw['torch_dtype'] = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        if cuatro_bits:
            from transformers import BitsAndBytesConfig
            kw['quantization_config'] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type='nf4', bnb_4bit_compute_dtype=kw['torch_dtype'])
    elif dev == 'mps':
        kw['torch_dtype'] = torch.float16
    else:
        kw['torch_dtype'] = torch.float32
    modelo = AutoModelForCausalLM.from_pretrained(ruta, **kw)
    if dev != 'cuda':
        modelo.to(dev)
    modelo.eval()
    return tok, modelo, dev


def medir(ruta, texto, ventana, paso, max_tokens, cuatro_bits, avisar):
    import torch
    tok, modelo, dev = cargar(ruta, cuatro_bits)
    ids = tok(texto, return_tensors='pt', add_special_tokens=False).input_ids[0]
    if max_tokens and ids.shape[0] > max_tokens:
        ids = ids[:max_tokens]
    usado = tok.decode(ids, skip_special_tokens=True)
    n = int(ids.shape[0])
    if n < 2:
        raise ValueError('El texto es demasiado corto.')
    tope = getattr(modelo.config, 'max_position_embeddings', None)
    if tope and ventana > tope:
        ventana = tope
        paso = min(paso, ventana)
    vs = ventanas(n, ventana, paso)
    nll, cuenta = 0.0, 0
    entrada = modelo.get_input_embeddings().weight.device
    with torch.no_grad():
        for k, (ini, fin, nuevos) in enumerate(vs):
            x = ids[ini:fin].unsqueeze(0).to(entrada)
            logits = modelo(x).logits[0]                     # (L, vocab)
            L = x.shape[1]
            m = min(nuevos, L - 1)                            # el primer token del texto no se puede predecir
            pred = logits[L - 1 - m:L - 1].float()           # predicciones de los m últimos tokens
            objetivo = x[0, L - m:]
            lp = torch.log_softmax(pred, dim=-1).gather(-1, objetivo.unsqueeze(-1)).squeeze(-1)
            nll += float(-lp.sum())
            cuenta += m
            avisar((k + 1) / len(vs))
    del modelo
    try:
        import torch as _t
        if _t.cuda.is_available():
            _t.cuda.empty_cache()
    except Exception:
        pass
    return {
        'modelo': ruta, 'tokens': cuenta, 'perplejidad': round(perplejidad(nll, cuenta), 3),
        'bits_por_byte': round(bits_por_byte(nll, len(usado.encode('utf-8'))), 4), 'ventana': ventana, 'dispositivo': dev,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--config', required=True)
    a = ap.parse_args()
    with open(a.config, encoding='utf-8') as f:
        c = json.load(f)
    with open(c['texto'], encoding='utf-8') as f:
        texto = f.read()
    filas, n = [], len(c['modelos'])
    for i, ruta in enumerate(c['modelos']):
        zen(fase='Midiendo ' + ruta, progreso=i / n, texto=ruta)
        t0 = time.time()
        try:
            r = medir(ruta, texto, int(c.get('ventana', 1024)), int(c.get('paso', 512)), int(c.get('max_tokens', 50000)), bool(c.get('cuatro_bits')),
                      lambda p, i=i: zen(progreso=(i + p) / n, texto=ruta + ': ' + str(round(p * 100)) + ' %'))
            r['segundos'] = round(time.time() - t0, 1)
            print(ruta + ': perplejidad ' + str(r['perplejidad']) + ' · ' + str(r['bits_por_byte']) + ' bits por byte · ' + str(r['tokens']) + ' tokens', flush=True)
        except Exception as e:  # un modelo que no carga no debe tirar los demás
            print(ruta + ': ' + repr(e), file=sys.stderr, flush=True)
            r = {'modelo': ruta, 'error': str(e)[:300]}
        filas.append(r)
    res = {'tipo': 'perplejidad', 'filas': filas}
    with open(c['salida'], 'w', encoding='utf-8') as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    zen(progreso=1, resultado=res)
    if all('error' in r for r in filas):
        sys.exit(1)


if __name__ == '__main__':
    main()
