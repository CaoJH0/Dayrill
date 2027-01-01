# Repository Guidelines

## Collaboration

Proceed directly for very simple requests, approved plans, or explicit instructions to start immediately. Otherwise, outline the proposed work and its scope in brief bullets or a table. When several options are viable, compare their trade-offs and recommend one. Wait for confirmation before starting. If the agreed plan needs to change, explain why and get confirmation before proceeding.

## Project Structure

Dayrill (日溪) is an offline Gantt editor. Keep markup, CSS, and JavaScript together in `index.html`. Browser regression scripts live in `tests/`. The `docs/` directory holds the user guide, roadmap, and README assets (`mark.svg`, `preview.png`, and `reschedule.gif`).

Keep the public template blank with five projects and no scheduled items. Preserve the single-line `plan-data` JSON block and its `VerticalGantt/1` format. Use fictional schedules for tests and screenshots. Keep personal files, backups, `.local/`, and `dist/` out of Git. Add an exception to `.gitignore` for each new public file, following the pattern `!/tests/v1.15.cjs`.

## Build, Test, and Development Commands

Open `index.html` in desktop Chrome or Edge without a build or server. Run Node.js commands from the repository root.

- `npm install --no-save --package-lock=false playwright` installs Playwright locally if missing.
- `node tests/v1.15.cjs` checks cross-project arrows offline in both browsers. Append `chrome` or `msedge` to select one.
- `node tests/v1.6-perf.cjs` benchmarks large schedules. Run it separately from other browser tests.

## Coding Style and Naming

Use LF line endings, two-space JavaScript indentation, single quotes, and camelCase names such as `applyModel`. Match the surrounding compact CSS. No formatter or linter is configured. Use uppercase names for root Markdown files and lowercase, hyphenated names under `docs/`.

## Tasks and Testing

Keep proposals in the [roadmap](docs/roadmap.md). Move confirmed tasks and acceptance criteria into [TODO.md](TODO.md). Check off tasks after verification and [clear released items](CONTRIBUTING.md#待办管理) after publication. Use Git for historical results.

Cover changed behavior with Playwright scripts named by version and optional topic, e.g. `v1.4-import.cjs`. No coverage threshold is configured. Run the [regression suite](CONTRIBUTING.md#运行测试) and use temporary copies for [manual checks](CONTRIBUTING.md#通用人工检查).

## Commits and Pull Requests

Follow the [commit guidelines](CONTRIBUTING.md#提交信息) and use `type: 中文描述`, e.g. `docs: 完善贡献指南`. Before committing, run `git status --short --untracked-files=all` and `git diff --check`.

Record user-facing changes under `未发布` in [CHANGELOG.md](CHANGELOG.md) using the [changelog guidelines](CONTRIBUTING.md#更新记录格式). In pull requests, describe the impact, link related issues when available, and report browsers tested and results. Include screenshots for visible changes.
