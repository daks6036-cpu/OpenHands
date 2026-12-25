# Big coding test — result snapshot (2026-12-25)

Free local model: Qwen3.5-4B Q3_K_S on a 2-CPU, 3.8 GB sandbox.
The 24/7 loop runs `TODO.md` one item per run inside `project/`.

## Scored state (hidden scorer, per module)

| Module | Result |
|---|---|
| task_model (A) | Partial: `Task` class exists, but in `task_model/task_model.py` (wrong path) and no `test_task_model.py` |
| storage (B) | Not created |
| markdown (C) | Not created |
| service (D) | Not created |
| cli (E) | Not created |
| api (F) | Not created |
| jsonparser (G) | Not created |

Items ticked `[x]`: 0 of 7.

## Run history
- Run 1 (conversation 98efa492): ended with an error after about 30 minutes.
- Run 2+: the loop is still running; see `watch-log.txt`.

## Problems seen
- The model put the module in a subfolder instead of the project root.
- Each item takes tens of minutes, so 7 items need several hours.
- Memory pressure: the model, the agent server and the TypeScript check compete for 3.8 GB.

## Files
- `project/` — the project as the agent left it (a copy, not a git repo).
- `watch-log.txt` — the watcher log.
