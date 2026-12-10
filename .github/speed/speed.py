"""Time models on a GitHub runner: per prompt, Ollama's prompt-reading and writing speed, then the time for a
typical answer (60 tokens). Base models from the Ollama registry: same size = same speed as our fine-tunes."""
import json, sys, urllib.request
model = sys.argv[1]
rows = json.load(open(".github/speed/prompts.json"))
def ask(p):
    body = {"model": model, "prompt": p, "raw": True, "stream": False,
            "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 60}}
    r = urllib.request.Request("http://localhost:11434/api/generate", json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(r, timeout=1800))
ask(rows[0]["prompt"])   # warm-up: load the model
res = {}
for r in rows:
    o = ask(r["prompt"])
    pt, pd = o.get("prompt_eval_count", 0), o.get("prompt_eval_duration", 1) / 1e9
    gt, gd = o.get("eval_count", 1), o.get("eval_duration", 1) / 1e9
    w = gd / max(gt, 1)
    res.setdefault(r["kind"], []).append((pt, pt / pd, gt / gd, pd + 60 * w, pd + 8 * w))   # 60-token answer (findings) / 8 (clean)
for k, v in res.items():
    v.sort(key=lambda x: x[3])
    med = v[len(v) // 2]
    print(f"{model:22} {k:6} n={len(v):2}  median prompt {med[0]:5} tok  read {sum(x[1] for x in v)/len(v):6.1f} tok/s  "
          f"write {sum(x[2] for x in v)/len(v):5.1f} tok/s  time/item with findings {med[3]:5.1f}s  clean {sorted(x[4] for x in v)[len(v)//2]:5.1f}s  max {v[-1][3]:5.1f}s")
