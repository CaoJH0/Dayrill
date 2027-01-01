# 贡献指南

[项目首页](./README.md) · [当前待办](./TODO.md) · [开发规划](./docs/roadmap.md) · [验收清单](./docs/acceptance.md) · [发布流程](#发布流程)

日溪以单个 HTML 文件交付。直接打开根目录的 [`index.html`](./index.html) 就能运行，无需构建。开发和测试使用虚构数据，公开模板始终保留五个空项目。

## 项目结构

根目录放应用入口和常用项目文档。根目录的 Markdown 文档用大写英文命名。专题文档放在 `docs/`，使用小写英文文件名，多个单词用连字符分隔。

| 路径 | 内容和维护时机 |
| --- | --- |
| [README.md](./README.md) | 项目介绍、在线体验、正式版下载、快速上手和文档导航。下载徽章通过 Shields.io 显示最新正式版，链接指向固定文件名 `Dayrill.html` |
| [LICENSE](./LICENSE) | 日溪程序和文档采用的 CC BY-NC 4.0 许可全文。署名、来源和使用说明见[版权与许可](./README.md#版权与许可) |
| [TODO.md](./TODO.md) | 当前迭代可逐项验收的工作和进度。开始迭代时从规划中拆出任务，验证通过后勾选 |
| [CHANGELOG.md](./CHANGELOG.md) | 面向使用者的变化、升级注意事项和下载入口。开发期间记在「未发布」，打标签前归入对应版本并补齐日期和链接 |
| [release.yml](./.github/workflows/release.yml) | 发布 GitHub Release 时，将对应提交的 `index.html` 作为 `Dayrill.html` 上传并下载核对 |
| CONTRIBUTING.md | 项目结构、维护约定、测试和发布流程。开发方式变化时更新本页 |
| [docs/guide.md](./docs/guide.md) | 当前正式版的详细操作、备份、升级和排错。功能变化时随版本更新 |
| [docs/roadmap.md](./docs/roadmap.md) | 后续版本要解决的问题、优先级、取舍和验收目标。调整范围或顺序时更新 |
| [docs/acceptance.md](./docs/acceptance.md) | 可以重复验证的场景和对应测试。新功能验收后补入，保留旧版回归场景 |
| [首页标志](./docs/mark.svg) · [截图](./docs/preview.png) · [改期演示](./docs/reschedule.gif) | 界面有明显变化时，用虚构排期更新截图和演示，核对图注中的日期与项目名称 |
| [tests/](./tests/) | 浏览器回归脚本。按版本命名，如 `v1.3.cjs`，需要拆分时加主题，如 `v1.4-export.cjs` |

**避免重复维护。** 新想法先写进规划，确定本次要做的工作再列入 TODO。任务完成后把可复用的检查步骤留在验收清单。打标签前整理已完成的待办，把尚未完成的任务移到下一迭代或退回规划。历史版本从更新记录和 Git 标签查阅。

## 开发与数据

- 页面结构、样式和程序都在 `index.html` 中，保持离线可用。演示数据和开发依赖单独存放。
- 公开模板的 `plan-data` 是单行 JSON，数据格式为 `VerticalGantt/1`。文件读取、自动保存和测试依赖这个独立数据块。修改格式前先验证旧文件升级及副本重开。
- v1.15 起，`plan.arrows` 是可选数组。每条记录含唯一的 `id`、来源任务 `from`、固定日期 `day` 和目标安排 `to`。起点和任务日期使用相同的日序号。两端必须分属不同项目，工期外的起点仍有效。任务归属继续使用同项目内的 `parent`。
- [`.gitignore`](./.gitignore) 默认忽略未列出的文件。新增公开文档、图片或测试时，逐项列出允许跟踪的路径。个人排期、备份、`.local/` 和 `dist/` 下的演示及发布文件留在本机。
- 提交前用 `git status --short --untracked-files=all` 和 `git diff --check` 检查范围与格式。单独检查新增文件。文档改动要核对相对链接、标题锚点、截图和下载入口。

## 运行测试

在仓库根目录使用能加载 `playwright` 的 Node.js 环境。默认依次运行已安装的桌面版 Chrome 和 Edge。应用本身无需安装这些开发依赖。

```sh
node -p "require('playwright/package.json').version"
```

若当前环境缺少 Playwright，可在根目录执行 `npm install --no-save --package-lock=false playwright`。确认能输出版本号后，逐项运行浏览器测试。

```sh
node tests/v1.1.cjs
node tests/v1.2.cjs
node tests/v1.3.cjs
node tests/v1.4-import.cjs
node tests/v1.4-export.cjs
node tests/v1.6-search.cjs
node tests/v1.6.cjs
node tests/v1.14.cjs
node tests/v1.15.cjs
```

命令末尾加 `chrome` 或 `msedge` 可只测一个浏览器，例如 `node tests/v1.4-import.cjs chrome`。测试使用虚构数据，在离线浏览器中运行。自动写入测试模拟文件选择器，真实授权、关闭重开和外部冲突还需按[验收清单](./docs/acceptance.md)检查。

### 大排期性能复测

单独运行 `node tests/v1.6-perf.cjs`，可在末尾指定 `chrome` 或 `msedge`。脚本分别生成 200、2,000、5,000 条安排，输出搜索和拖动的中位数、第 95 百分位数及最慢样本，还会测量 80 次编辑前后的 JavaScript 堆占用。测量时避免同时运行其他浏览器测试。

默认测工作区。要在同一台机器上对照历史版本，可在 PowerShell 中指定已有的 Git 标签或提交。脚本直接读取对应版本的 `index.html`，无需切换分支。

```powershell
$env:DAYRILL_REF = 'v1.4'
node tests/v1.6-perf.cjs
$env:DAYRILL_REF = 'dea55f4'
node tests/v1.6-perf.cjs
Remove-Item Env:DAYRILL_REF
node tests/v1.6-perf.cjs
```

采样条件和目标见[开发规划](./docs/roadmap.md)。各机器运行时间有差异，脚本会检查命中数、工期和备注，性能是否达标请对照同机结果判断。

## 发布流程

**先完成验收和文档同步，提交并推送到 `main`，再打标签，最后发布 GitHub Release。** GitHub 的源码包取自标签指向的提交。打标签后补到 `main` 的文档不会进入该版本的源码包。

### 1. 确认版本和验收结果

- [ ] 确定本次发布范围、发布日期（UTC）和标签 `v<主版本>.<次版本>`。从 v1.15 起，正式版附件统一命名为 `Dayrill.html`。
- [ ] 核对 `index.html` 有五个空项目、零条安排。「操作说明」→「关于日溪」中的版本、作者和许可应与本次发布一致。
- [ ] [运行回归测试](#运行测试)，用独立的虚构演示文件完成[人工验收](./docs/acceptance.md)。记录实际结果，确认验收通过。

### 2. 同步文档并提交

- [ ] 在 [CHANGELOG](./CHANGELOG.md) 中将本次发布的条目从「未发布」移入对应版本。补齐日期、主要变化、升级注意事项、Release 链接和空白版下载链接，据此起草发布说明。
- [ ] 核对 [README](./README.md) 和[使用指南](./docs/guide.md)中的操作、升级步骤及版权说明。界面有明显变化时，用虚构排期更新首页截图和演示。
- [ ] 在 [TODO](./TODO.md) 中整理完成情况和验收结果，同步[开发规划](./docs/roadmap.md)的阶段状态及[验收清单](./docs/acceptance.md)。若要保留原始交付清单，链接到整理前的具体提交。
- [ ] 检查相对链接、标题锚点和图片。首页和使用指南使用 `releases/latest/download/Dayrill.html`。更新记录和每版发布说明使用 `releases/download/<标签>/Dayrill.html`，保留早期版本的原始下载地址。
- [ ] 确认代码、文档和图片均已提交，工作区干净，演示和个人文件未纳入版本库。推送到 `main`，核对本地和 GitHub 上的提交号一致，记下该提交号。发现遗漏时，先补齐、推送并重新核对，再进入下一步。

### 3. 打标签并发布

- [ ] 确认本地和远端没有同名标签。在上一步核对的提交上创建附注标签，只推送该标签，确认远端标签指向同一提交。
- [ ] 记录标签中 `index.html` 的字节数和 SHA-256。用 Chrome 和 Edge 离线打开副本，核对空白状态、新建、另存和重开。
- [ ] 在 GitHub Release 中选择已推送的标签，写明主要变化、下载与升级方式、版权与许可、附件大小和 SHA-256，发布为最新正式版。无需手动上传附件。
- [ ] 在 Actions 中确认「上传 Dayrill.html」成功。发布正式版或预发布版都会触发[工作流](./.github/workflows/release.yml)，只推送标签或保存草稿不会触发。上传完成后，新版本的下载链接才可用。

如需补传或复核，进入 **Actions → 上传 Dayrill.html → Run workflow**，选择 `main`，输入已有 Release 的标签。工作流从该标签读取 `index.html`。如果已有同名附件，只下载比对，内容不一致时会报错并保留原件。

### 4. 下载复核

- [ ] 核对首页徽章、最新发布页和更新记录中的版本。分别从徽章和更新记录下载 `Dayrill.html`，比对两份附件与标签中 `index.html` 的字节数和 SHA-256。
- [ ] 下载 ZIP 和 tar.gz 两种源码包，逐文件对照标签中的内容，确认文档、预览图和许可齐全，包内 `index.html` 与下载的 HTML 一致。

### 发布后如何修正

**保留已发布的标签，不随 `main` 的后续提交移动。**

| 情况 | 处理方式 |
| --- | --- |
| 补充下载复核结果或更正发布说明 | 直接编辑 GitHub Release 说明 |
| 标签内容正确，附件误传 | 从原标签重新提取并替换附件，重新下载复核。在发布说明中保留首次发布日期，另记更换日期 |
| 修正文档中的错漏 | 提交到 `main`，随下一版源码包交付 |
| 需要重新交付修改后的程序或源码包 | 使用新版本号和新标签，重新走发布流程 |
