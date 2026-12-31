# 贡献指南

[项目首页](./README.md) · [当前待办](./TODO.md) · [开发规划](./docs/roadmap.md) · [验收清单](./docs/acceptance.md)

日溪以单个 HTML 文件交付。直接打开根目录的 [`index.html`](./index.html) 就能运行，无需构建。开发和测试使用虚构数据，公开模板始终保留五个空项目。

## 项目结构

根目录放应用入口和常用项目文档。根目录的 Markdown 文档用大写英文命名。专题文档放在 `docs/`，使用小写英文文件名，多个单词用连字符分隔。

| 路径 | 内容和维护时机 |
| --- | --- |
| [README.md](./README.md) | 项目介绍、在线体验、正式版下载、快速上手和文档导航。发布或入口变化时更新 |
| [LICENSE](./LICENSE) | 日溪程序和文档采用的 CC BY-NC 4.0 许可全文。署名、来源和使用说明见[版权与许可](./README.md#版权与许可) |
| [TODO.md](./TODO.md) | 当前迭代可逐项验收的工作和进度。开始迭代时从规划中拆出任务，验证通过后勾选 |
| [CHANGELOG.md](./CHANGELOG.md) | 面向使用者的变化、升级注意事项和下载入口。已完成待发布的变化记在「未发布」，有正式版本后再补发布日期和发布链接 |
| CONTRIBUTING.md | 项目结构、维护约定、测试和发布流程。开发方式变化时更新本页 |
| [docs/guide.md](./docs/guide.md) | 当前正式版的详细操作、备份、升级和排错。功能变化时随版本更新 |
| [docs/roadmap.md](./docs/roadmap.md) | 后续版本要解决的问题、优先级、取舍和验收目标。调整范围或顺序时更新 |
| [docs/acceptance.md](./docs/acceptance.md) | 可以重复验证的场景和对应测试。新功能验收后补入，保留旧版回归场景 |
| [docs/preview.png](./docs/preview.png) | 首页截图。界面有明显变化时用虚构排期重新截图 |
| [tests/](./tests/) | 浏览器回归脚本。按版本命名，如 `v1.3.cjs`，需要拆分时加主题，如 `v1.4-export.cjs` |

**避免重复维护。** 新想法先写进规划，确定本次要做的工作再列入 TODO。任务完成后把可复用的检查步骤留在验收清单。发布后清理已完成的待办，把尚未完成的任务明确移到下一迭代或退回规划。历史版本从更新记录和 Git 标签查阅。

## 开发与数据

- 页面结构、样式和程序都在 `index.html` 中，保持离线可用。演示数据和开发依赖单独存放。
- 公开模板的 `plan-data` 是单行 JSON，数据格式为 `VerticalGantt/1`。文件读取、自动保存和测试依赖这个独立数据块。修改格式前先验证旧文件升级及副本重开。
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

## 发布检查

1. 核对当前迭代的完成情况，运行回归测试并记录人工验收结果。准备独立的虚构演示文件，供验收时使用。
2. 确认待发布提交中的 `index.html` 仍是空白模板，核对「操作说明」→「关于日溪」中的版本号、作者和许可。标签格式为 `v<主版本>.<次版本>`，例如 `v1.4`。发布时将标签指向已验收的提交。
3. 从该标签原样提取 `index.html`，命名为 `Dayrill-<标签>.html`，例如 `Dayrill-v1.4.html`。用 Chrome 和 Edge 离线打开，核对五个空项目、零条安排、新建和另存副本。
4. 在 GitHub Release 上传空白 HTML，写明更新与升级方式。重新下载附件，与标签中的 `index.html` 核对文件大小和 SHA-256。
5. 将[更新记录](./CHANGELOG.md)中已发布的条目从「未发布」移到对应版本，核对 README 和更新记录中的下载链接。同一版本更换附件时，保留首次发布日期，另记附件更新日期。
