# wdk-review-demo

Test bed for the WDK review bot: a small fine-tuned model (Granite 4.2 3B, LoRA, 4-bit GGUF) that reviews the
JSDoc and unit tests a pull request changes, and comments on the changed lines.

- `src/`, `tests/`: sample WDK-style code (synthetic, written for the training dataset's exam; not real WDK code).
- `.github/workflows/wdk-review.yml`: runs [wdk-review-action](https://github.com/quocle108/wdk-review-action) on every PR.
