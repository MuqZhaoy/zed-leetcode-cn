# zl Domain Glossary

- **ProblemRef** — API identity of a problem: `slug`, `questionId`, `frontendQuestionId`. Required by the CN judge payload.
- **ProblemStatement** — full problem content fetched from LeetCode CN (title, difficulty, statement, code snippets, sample cases, tags).
- **ProblemWorkspaceMeta** — local `.meta.json` for a problem folder; enough to judge a solution without refetching the statement.
- **Verdict** — immutable result of a run/submit. `kind: "accepted"` or `kind: "failed"`; failed carries a `failure` reason plus diagnostics. Parsed once at the adapter boundary from judge JSON.
- **ProgressEntry** — local submission state for one problem. Discriminated by `kind`: `accepted` requires `acceptedAt`; `attempted` has no accepted facts. A failed later submit never downgrades an accepted entry.
- **ProgressFile** — `~/.config/zl/progress.json` content: `records` keyed by problem slug. Legacy `status: AC|TRIED` records are migrated at read time.
- **AuthSession** — an authenticated LeetCode CN session (`cookie` + `csrf`, optional `username`). Missing csrf is rejected at the cookie-parsing boundary.
- **SubmissionComment** — the two managed comment lines written at the top of a solution file: latest submission link + all-submissions link.
