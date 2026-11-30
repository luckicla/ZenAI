# Catálogo de modelos de ZenAI

`modelos.json` es la fuente única. La app, el CLI y la web lo piden en vivo a
`https://raw.githubusercontent.com/luckicla/ZenAI/main/catalog/modelos.json`
(la app lleva una copia de respaldo en `resources/catalog`).

## Cómo actualizarlo
1. Edita `modelos.json` y haz commit a `main`: la app lo coge sola, sin nueva versión.
2. Cambia `actualizado` (AAAA-MM-DD) y mantén el esquema del contrato.
3. Comprueba que el JSON es válido: `python3 -m json.tool catalog/modelos.json > /dev/null`.
4. Comprueba cada `tag` en ollama.com/library/<modelo>/tags (o en huggingface.co para `hf.co/…`).
5. Si cambias la copia de respaldo, actualiza también `app/resources/catalog` y `cli`.

## Campos clave
- `modelo_inicial`: modelo que se ofrece primero (sin censura, pequeño). `modelo_inicial_alternativo`: el oficial `llama3.2:3b`.
- `prioridad`: mayor = sale antes. Los sin censura recomendados para portátil, los más altos.
- `disco_gb` / `ram_gb`: ver abajo. `ram_gb` es para contexto 4k en q4; más contexto, más RAM.
- `sin_censura:true` + `nota_censura`: abliterated o entrenados sin rechazos. Úsalos con cabeza.

## Tamaños estimados
Los tamaños salen de las páginas de etiquetas de ollama.com (30-11-2026). Los de los tags
siguientes son estimados (≈0.6 GB por mil millones de parámetros en q4) y conviene
revisarlos al verlos en ollama.com: ver la lista al final.

- `codellama:13b`
- `codellama:34b`
- `codellama:7b`
- `deepcoder:1.5b`
- `deepcoder:14b`
- `deepseek-coder:1.3b`
- `deepseek-coder:33b`
- `deepseek-coder:6.7b`
- `exaone-deep:2.4b`
- `exaone-deep:32b`
- `exaone-deep:7.8b`
- `functiongemma:270m`
- `glm4:9b`
- `hf.co/bartowski/huihui-ai_Qwen3-14B-abliterated-GGUF:Q4_K_M`
- `hf.co/mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF:Q4_K_M`
- `huihui_ai/Qwen3.8-abliterated:27b`
- `huihui_ai/aya-expanse-abliterated:32b`
- `huihui_ai/aya-expanse-abliterated:8b`
- `huihui_ai/command-r7b-abliterated:7b`
- `huihui_ai/deephermes3-abliterated:8b`
- `huihui_ai/deepscaler-abliterated:1.5b`
- `huihui_ai/devstral-abliterated:24b`
- `huihui_ai/magistral-abliterated:24b`
- `huihui_ai/openthinker-abliterated:32b`
- `huihui_ai/openthinker-abliterated:7b`
- `huihui_ai/qwen2.5-1m-abliterated:14b`
- `huihui_ai/qwen2.5-1m-abliterated:7b`
- `huihui_ai/smallthinker-abliterated:3b`
- `huihui_ai/tulu3-abliterate:8b`
- `llama3.3:70b`
- `llava-llama3:8b`
- `magistral:24b`
- `paraphrase-multilingual:278m`
- `phi4-mini-reasoning:3.8b`
- `qwen2.5vl:32b`
- `qwen2.5vl:3b`
- `qwen2.5vl:72b`
- `qwen2.5vl:7b`
- `translategemma:12b`
- `translategemma:27b`
- `translategemma:4b`
- `wizardlm-uncensored:13b`
- `yi-coder:1.5b`
- `yi-coder:9b`
