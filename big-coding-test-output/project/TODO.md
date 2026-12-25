# TODO — Big coding test (multi-file app + larger standalone libraries)

Build a small but real **task-tracker** app as a set of Python modules in this
folder, plus two standalone library tasks. Do **ONE** item per run, from the top.
Tick it with `[x]` when `python3 -m unittest test_<name>` passes (write that test
file too). Run the code and its tests yourself before ticking. Do not ask for
approval. Use only the Python standard library. Modules import each other by
filename, e.g. `from task_model import Task`.

## App: `todoapp` (modules A, B, D, E, F)

- [ ] A. `task_model.py`: define `class Task` with fields `id: int`,
      `title: str`, `done: bool = False`, `created_at: str` (ISO-8601,
      e.g. `"2026-12-25T10:00:00"`), `tags: list[str] = []`; methods
      `to_dict() -> dict`, `@classmethod from_dict(cls, d: dict) -> Task`,
      and `__str__(self) -> str` (something readable). Add `test_task_model.py`.

- [ ] B. `storage.py`: `class TaskStorage` with `__init__(self, path: str)`
      (JSON file; create it if missing/empty), `load() -> list[Task]`,
      `save(tasks: list[Task]) -> None`, `add(self, title: str,
      tags: list[str] = []) -> Task` (assigns the smallest unused positive
      integer id, persists, returns it), `get(self, task_id: int) -> Task`
      (raises `KeyError` if absent), `remove(self, task_id: int) -> None`
      (raises `KeyError`), `update(self, task_id: int, **fields) -> Task`
      (raises `KeyError`). Add `test_storage.py`.

- [ ] C. `markdown.py`: `def render(text: str) -> str` turning a small Markdown
      subset into HTML: headings `#`..`######` (space then text) -> `<h1>`..`<h6>`;
      bold `**x**` -> `<strong>`; italic `*x*` or `_x_` -> `<em>`; inline code
      `` `x` `` -> `<code>`; fenced code blocks ```` ``` ```` on their own line ->
      `<pre><code>`; unordered list items `- ` or `* ` -> `<ul><li>`; ordered list
      items `1. `, `2. ` ... -> `<ol><li>`; links `[text](url)` -> `<a href>`;
      plain paragraphs -> `<p>`; escape `&`, `<`, `>` in text. Add `test_markdown.py`.

- [ ] D. `service.py`: `class TaskService` with `__init__(self, storage:
      TaskStorage)`, `create(self, title: str, tags: list[str] = []) -> Task`,
      `complete(self, task_id: int) -> Task` (sets `done=True`; `KeyError` if
      absent), `uncomplete(self, task_id: int) -> Task`, `list(self,
      filter_done: bool | None = None, tag: str | None = None) -> list[Task]`,
      `remove(self, task_id: int) -> None`, `rename(self, task_id: int,
      title: str) -> Task`. Add `test_service.py`.

- [ ] E. `cli.py`: a command-line interface using `argparse` and the modules
      above. Default store path `./tasks.json` unless `--db PATH` is given.
      Subcommands: `add "title" [--tags a b ...]`, `list [--done] [--tag X]`,
      `done <id>`, `undone <id>`, `rm <id>`, `rename <id> "new title"`. Expose
      `def main(argv: list[str] | None = None) -> int` (0 on success, nonzero on
      error) so it can be driven without subprocess. `add` prints the new task id.
      Add `test_cli.py`.

- [ ] F. `api.py`: a tiny HTTP server over `TaskService` + `TaskStorage`. Expose
      `def make_server(storage_path: str, port: int)` returning a
      `http.server.HTTPServer` (not yet serving) so tests can start it in a
      thread, with routes: `GET /tasks` -> JSON array of tasks;
      `POST /tasks` (body `{"title":..,"tags":[..]}`) -> 200 + created task JSON;
      `POST /tasks/<id>/done` -> 200 + task JSON (`done=True`);
      `DELETE /tasks/<id>` -> 204. Standard library only. Add `test_api.py`.

## Standalone library task (hard)

- [ ] G. `jsonparser.py`: `def parse(s: str) -> object` implementing a JSON parser
      with the standard library only: objects, arrays, strings (with escapes
      `\" \\ \/ \b \f \n \r \t \uXXXX`), numbers (int, float, negative, exponent),
      `true`/`false`/`null`, whitespace. Raise `ValueError` on any invalid input.
      `parse(json.dumps(x)) == x` must hold for those types. Add
      `test_jsonparser.py`.
