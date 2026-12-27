# zed-leetcode-cn

Solve [LeetCode CN](https://leetcode.cn) problems inside [Zed](https://zed.dev): a Bun/TypeScript CLI (`zl`), a Zed dev extension (MCP context server), and Zed tasks/keybindings.

> Inspired by [leetcode-runner](https://github.com/xuhuafeifei/leetcode-runner) / [leetcode-zed](https://github.com/Rohan-Muslekar/leetcode-zed).
> Platform target: **leetcode.cn** (Chinese problem statements, CN judge).

## Features

- **Search / pick problems**: keyword, difficulty, tag slug, and your real account status (`AC` / `TRIED` / `NOT_STARTED`)
- **Daily / random** problem commands; random prefers unsolved problems
- **Open a problem**: creates a folder with `README.md` (statement), `solution.<ext>` (official snippet), `tests.txt` (sample input), and `.meta.json`
- **Run sample tests & submit** against the LeetCode CN judge (`zl test`, `zl submit`), with custom test input support
- **Submission history** per problem (`zl submissions`)
- **Local progress tracking**: `~/.config/zl/progress.json` (AC/TRIED, attempts, acceptedAt, runtime/memory, submission id); `zl board` shows official AC counts/beats + local records
- **Submission links in the solution file**: after submit, two clickable comment lines are inserted at the top (latest submission link + all-submissions link)
- **Zed tasks** for Test / Submit / test-selected-input / daily / random, plus optional keybindings
- **MCP server** (`zl mcp`) exposing tools/prompts for the Zed Agent panel

## Requirements

- macOS (tested), Zed, [Bun](https://bun.sh)
- A leetcode.cn account (for `test` / `submit` / `status` filters / board)

## Install

```bash
git clone https://github.com/MuqZhaoy/zed-leetcode-cn.git
cd zed-leetcode-cn
./scripts/install.sh
```

The script installs `~/.local/bin/zl` (wrapper around this repo's CLI) and merges the LeetCode tasks into `~/.config/zed/tasks.json` by label: existing tasks are preserved, missing LeetCode tasks are added, and a backup is written before any change. If the existing file is not a valid JSON array it is left untouched and our tasks go to `tasks.json.leetcode-cn` for manual merging.

Then in Zed:

1. Open the command palette (`cmd-shift-p`) and run **`zed: install dev extension`**.
2. Select the `extension/` directory of this repo. (Requires Rust + the `wasm32-wasip2` target; Zed installs the target via rustup if missing.)

Optional keybindings — add to `~/.config/zed/keymap.json`:

```json
[
  {
    "context": "Workspace && !Terminal",
    "use_key_equivalents": true,
    "bindings": {
      "cmd-alt-j": ["task::Spawn", { "task_name": "LeetCode: Test (当前文件)" }],
      "cmd-alt-k": ["task::Spawn", { "task_name": "LeetCode: Submit (当前文件)" }]
    }
  }
]
```

Notes:
- Task labels are in Chinese (`当前文件` = current file) to match the tasks file.
- These bindings override Zed defaults `cmd-alt-j` (multi-workspace sidebar) and `cmd-alt-k` (agent thinking mode) in the `Workspace && !Terminal` context.
- Built-in alternatives: `cmd-shift-r` (task picker), `cmd-alt-r` (rerun last task).

## Authentication

Log in to https://leetcode.cn in a browser, then import cookies:

```bash
# 1) Cookie-Editor JSON export
zl auth import ~/Downloads/cookies.json

# 2) "Copy as cURL" from DevTools → Network, saved to a file
zl auth import ~/Downloads/curl.txt

# 3) Raw cookie header string
zl auth cookie "LEETCODE_SESSION=...; csrftoken=..."

# 4) Individual fields
zl auth set --session <LEETCODE_SESSION> --csrf <csrftoken>

zl auth status
```

Session is stored at `~/.config/zl/session.json` (mode `0600`, plaintext cookies). Override the config directory with `ZL_CONFIG_DIR`.

## Usage

```bash
zl list 两数之和 --limit 5
zl list --status NOT_STARTED --tag dynamic-programming --difficulty medium --limit 10
zl list --status AC --limit 10
zl daily --open
zl random --open
zl open 146 --lang cpp --open
zl read 146
zl test 146-lru-cache/solution.cpp
zl test 146-lru-cache/solution.cpp --case 'nums = [2,7,11,15]\ntarget = 9'
zl submit 146-lru-cache/solution.cpp
zl submissions 146-lru-cache/solution.cpp --limit 10
zl board
zl board --json
zl mcp
```

- `--tag` uses LeetCode tag slugs (`hash-table`, `linked-list`, `dynamic-programming`, ...).
- Supported language aliases: `cpp`, `python3` (`python`, `py`), `rust`, `java`, `golang` (`go`), `c`, `javascript`, `typescript`, `csharp`, `kotlin`, `swift`, `ruby`, `php` (must exist in the problem's code snippets).
- After `zl submit`, the solution file gets two comment lines at the very top (language-appropriate comment prefix):

```cpp
// 最近提交: [Accepted](https://leetcode.cn/submissions/detail/<id>/) 2 ms / 14.5 MB - 2026/12/28 01:54:17
// 提交记录: https://leetcode.cn/problems/two-sum/submissions/
```

- `zl open` does not overwrite existing `README.md` / `solution.*` / `tests.txt`; pass `--force` to regenerate.

## Submitting from Zed

Zed extensions cannot add toolbar buttons, so use tasks or keybindings:

- Open `solution.cpp` in Zed.
- `cmd-alt-j` (optional keybinding) or `cmd-shift-r` → `LeetCode: Test (当前文件)`.
- `cmd-alt-k` (optional keybinding) or `cmd-shift-r` → `LeetCode: Submit (当前文件)`.
- Tasks save the current file before running and show output in the terminal panel.
- Or run `zl test <file>` / `zl submit <file>` in any terminal.

## Progress file safety

`~/.config/zl/progress.json` is written after each submit. If the file is corrupted, the next submit backs it up to `progress.json.corrupt-<timestamp>.bak`, prints a warning, and starts a fresh file; online submission results are still shown.

## MCP server

`zl mcp` is a stdio MCP server (newline-delimited JSON-RPC). Tools:

`leet_list`, `leet_daily`, `leet_read`, `leet_open`, `leet_random_unsolved`, `leet_test`, `leet_submit`, `leet_submissions`, `leet_board`

Prompts: `leet-open`, `leet-daily`, `leet-read`, `leet-list`.

> Note: Zed is deprecating MCP-server extensions in favor of the MCP registry, and new MCP extension submissions to the Zed Extension Registry are not accepted at this time. This repo is meant to be used as a dev extension / local install.

## Architecture (lightweight DMMF)

`cli/src` is split by domain / adapters / workflows:

- `domain/` — pure types and logic, no I/O:
  - `model.ts`: `ProblemRef`, `ProblemStatement`, `Verdict` (discriminated union), `ProgressEntry` (accepted vs attempted), `AuthSession`, ...
  - `verdict.ts`: boundary parser from CN judge JSON to `Verdict`
  - `progress.ts`: pure `nextProgress` transition + `summarizeProgress`
  - `submission-comment.ts`: pure header comment upsert
  - `parse.ts`: difficulty/status input parsers
- `adapters/` — all I/O at the edges:
  - `leetcode-cn.ts`: GraphQL/REST client; raw JSON parsed once into domain types
  - `session-store.ts`: cookie parsing (requires both session + csrf) and `session.json`
  - `progress-store.ts`: `progress.json` read/write, legacy `status: AC|TRIED` migration, corrupt-file backup
  - `zed.ts`: open files in Zed
- `workflows/` — use cases combining domain + adapters:
  - `problems.ts`: catalog, open/read, daily/random, submissions
  - `judge.ts`: run/submit, progress update, submission comment
  - `board.ts`: official + local board
- `format.ts`: pure output formatting; `main.ts`: CLI; `mcp.ts`: MCP server

Extension (`extension/src/lib.rs`) is a thin boundary adapter: a pure `resolve_launch` function picks the CLI path (`ZL_BIN` at build time → runtime/build `$HOME/.local/bin/zl` → `zl` on PATH) and launches `zl mcp`; the pure resolver has host unit tests.

Design notes: `ProgressEntry` cannot be `accepted` without `acceptedAt`; a failed submit never downgrades an accepted entry; progress parsing reports corrupt files instead of silently overwriting them; submission link insertion is pure. Domain terms: `cli/GLOSSARY.md`.

## Development

```bash
cd cli
bun install
bun test          # 25 tests (domain model, mock judge server, progress migration/corruption, comment links, ...)
bunx tsc --noEmit

cd ../extension
cargo test
cargo check --target wasm32-wasip2
```

## Limitations

- leetcode.cn only; `zl test` / `zl submit` use LeetCode's server-side judge (requires login), not local compilation.
- No local debugger harness (unlike the JetBrains leetcode-runner).
- No custom UI panels/buttons (Zed extension API limitation).
- Linux/Windows are untested.

## License

MIT
