# wdk-review-demo

Test bed for the WDK review bot: a small fine-tuned model (Granite 4.2 3B, LoRA, 4-bit GGUF) that reviews the
JSDoc and unit tests a pull request changes, and posts warnings on the changed lines.

- `src/`, `tests/`: sample WDK-style code (synthetic, written for the training dataset's exam; not real WDK code).
- `.github/wdk-review/`: the reviewer (`review_pr.py`, standard Python only) and the chunker it shares with training.
- `.github/workflows/wdk-review.yml`: runs on every PR that touches `src/`, `index.js` or `test*/`.
- The model file lives in the release `model-v6` of this repo (split into two parts, GitHub's 2 GB file limit).

Run locally (with Ollama running and the model created as `wdk-review`):

```bash
python3 .github/wdk-review/review_pr.py --base main
python3 .github/wdk-review/review_pr.py --all
```
