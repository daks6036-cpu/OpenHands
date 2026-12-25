# toolbox — big coding test

A deliberately larger, multi-file coding benchmark for the autonomous 24/7 agent.

It builds a small but real **task-tracker** app out of standalone Python modules
(`task_model`, `storage`, `service`, `cli`, `api`) that import each other by
filename, plus two standalone library tasks (`markdown`, `jsonparser`).

The agent works through `TODO.md` one item per run. Hidden checks (kept outside
this folder) score each finished module independently.
