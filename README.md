# Dayrill · 日溪

**[在线体验](https://caojh0.github.io/Dayrill/)** · **[下载空白版 HTML（v1.11）](https://github.com/CaoJH0/Dayrill/releases/download/v1.11/Dayrill-v1.11.html)** · [使用指南](./docs/guide.md) · [更新记录](./CHANGELOG.md)

一份可以离线编辑的纵向甘特图。每个项目占一列，日期从上往下排，同一天的安排横向对齐。程序和排期保存在同一个 HTML 文件里。

*A minimalist, offline-first vertical Gantt chart in a single HTML file.*

![虚构的周末市集排期，展示场地筹备、视觉设计、摊位招募、现场活动和宣传推广五个项目](./docs/preview.png)

预览图使用虚构数据。空白版有五个空项目，默认显示从当月开始的三个月。

## 下载与离线使用

1. 在 [GitHub Releases](https://github.com/CaoJH0/Dayrill/releases/latest) 下载附件中的 HTML 文件，用桌面版 Chrome 或 Edge 打开。无需安装或注册。
2. 双击项目名改名。单击列内空白处添加节点，向下拖动创建持续任务。
3. 点击右上角的**关联原文件**，选择刚打开的 HTML 并允许写入。修改后确认显示**已保存**再关闭。

**在线体验时，修改只留在当前页面。** 刷新或关闭前请点击**另存副本**，下载可继续编辑的 HTML。使用本地文件时，也可以用这个按钮备份。

## 常用操作

| 想做什么 | 从这里开始 |
| --- | --- |
| 对照项目、调整工期、固定节点日期 | [在图上操作](./docs/guide.md#在图上操作) |
| 查找任务、筛选未来七天的安排 | [搜索与筛选](./docs/guide.md#搜索与筛选) |
| 恢复自动保存或处理文件冲突 | [保存和备份](./docs/guide.md#保存和备份) |
| 把旧排期带到新版 | [升级旧排期](./docs/guide.md#升级旧排期) |
| 只分享选定的项目和日期范围 | [导出 PNG 或 PDF](./docs/guide.md#分享图片和-pdf) |
| 查看版本、作者和许可 | [关于日溪](./docs/guide.md#查看版本与许可) |

**分享前请核对范围。** HTML 副本包含所有项目和备注，包括隐藏的内容。图片和 PDF 不含备注，只展示勾选项目中符合日期范围和筛选条件的安排。

## 项目开发

应用入口是 [`index.html`](./index.html)，无需构建。请用副本记录个人安排，保留仓库中的空白模板。

[当前待办](./TODO.md) · [开发规划](./docs/roadmap.md) · [项目结构与贡献指南](./CONTRIBUTING.md) · [验收清单](./docs/acceptance.md)

## 版权与许可

Copyright © 2026 [CaoJH0](https://github.com/CaoJH0)

Dayrill · 日溪的程序和随附文档采用 [知识共享 署名—非商业性使用 4.0 国际许可协议（CC BY-NC 4.0）](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans)。可查阅[中文法律文本](https://creativecommons.org/licenses/by-nc/4.0/legalcode.zh-hans)或仓库内的[许可全文](./LICENSE)。

- **非商业使用**　个人安排、学习和公益活动等非商业用途可以免费使用，也可以按协议分享和改编。
- **商业授权**　主要为了取得商业优势或金钱报酬而使用日溪，请先取得 CaoJH0 的书面授权。例如，企业用日溪为收费项目安排内部工期，即使不单独收取软件费用，也属于此类用途。可通过 [GitHub Issues](https://github.com/CaoJH0/Dayrill/issues) 咨询，请勿在公开留言中附上私人排期。
- **分享与改编**　分享程序或含程序的 HTML 副本时，请保留作者署名、版权声明、[项目来源](https://github.com/CaoJH0/Dayrill)和许可链接，注明修改并保留已有修改记录。请勿对他人按协议享有的权利施加额外限制。

这份许可不要求你公开排期，也不会自动适用于你填写的项目、任务、备注或导出图表中的自有内容。
