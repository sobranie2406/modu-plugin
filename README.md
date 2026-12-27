# 默读插件

供默读安装的独立插件包。

开发、设置入口与本机调试方式见[插件开发规范](DEVELOPMENT.md)。

[GitHub](https://github.com/sobranie2406/modu-plugin) · [Gitee 镜像](https://gitee.com/sobranie2406/modu-plugin)

## 开发与更新约定

- 插件负责自己的功能规则、算法、网站适配、依赖和配置，这些内容随插件包独立更新。
- 默读提供稳定、可复用的底层接口，负责隔离执行、权限校验和数据安全；不按插件 ID 编写专属功能分支。
- 使用现有接口的功能升级只更新插件。确需新增底层能力时，声明所需能力并保持旧调用兼容。
- 权限和执行额度按实际功能申请，经审核、用户确认和宿主能力协商后使用。
- 插件的功能入口和设置放在插件页；书籍和阅读菜单只注册动作。证书、账号密钥和本机配置不得打入插件包。
- 发布新版本并签名上架，保留旧版安装包，不替换同版本的文件。具体接口和调试方式见[开发规范](DEVELOPMENT.md)。

| 插件 | 用途 | 权限 | 默读版本 |
| --- | --- | --- | --- |
| 私密书籍 | 管理私密书籍，设置显示、导入和隐藏规则 | 脚本执行、私密管理与策略、书籍菜单、本机设置 | 1.3.10+ |
| 随读测验 | 按书设置 EPUB 测验提醒、选段出题和复习错题 | 脚本执行、阅读与划词动作、正文、AI、对话框、插件存储、分享 | 1.3.16+ |
| DeepSeek V4.1 词表 | 在本机估算 DeepSeek 模型的 Token 用量和费用 | 分词词表（`ai:tokenizer`） | 1.3.19+ |
| 视角提示 | 在横排 EPUB 页眉显示当前段落的叙述视角 | 阅读动作、章节内容、阅读位置和标注 | 1.3.15+ |
| 文字整理 | 整理所选文字的空格和换行 | 脚本执行、划词动作 | 1.3.10+ |
| 查词预处理 | 原词未命中时尝试英语词形、法语前缀和正则规则 | 脚本执行、查词变体 | 1.3.10+ |
| 网页稍后阅读 | 识别网页正文和元数据，导出 Markdown 或加入书架 | 脚本执行、指定网页采集、离线正文提取 | 1.3.10+ |
| 示例提示词包 | 两个可配置提示词模板与一个划词动作 | AI 提示词、划词动作 | 1.3.10+ |

插件不随默读安装。在「设置 → 插件」打开「启用插件」，再下载安装，或导入下载好的 `.moduplugin`。
插件页面会自动加载已审核目录，提供下载安装、权限预览和确认。
普通安装只接受经过项目审核、文件校验一致的插件版本。启用后才显示插件入口，停用后移除入口。本机开发调试使用独立的临时会话，参见[开发说明](DEVELOPMENT.md#实机调试)。

## 审核与上架

默读 1.3.15 及以上从已签名的 [catalog-v2.json](catalog-v2.json) 读取状态为 `reviewed` 的插件。默读 1.3.14 及以下继续使用 [catalog.json](catalog.json) 的已签名快照。
清单逐版本记录源码目录、最低默读版本、安装包及全部文件的 SHA-256，并注明审核记录。
本批记录为 Codex 执行的技术审核，不代表用户人工审核。打包脚本只生成并校验已上架版本。
默读使用内置公钥验证清单签名，再核对安装包和全部文件指纹。
插件使用的接口与权限受当前默读支持时，可独立安装或升级，无需同时更新默读。
审核源清单为 [catalog.source.json](catalog.source.json)，签名发布文件为 `catalog-v2.json`。

## 下载

- [DeepSeek V4.1 词表 1.0.0](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.tokenizer-deepseek-1.0.0.moduplugin) · [使用说明与词表来源](packages/deepseek-tokenizer/README.md)
- [随读测验 1.0.0](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.reading-quiz-1.0.0.moduplugin) · [使用与数据说明](packages/reading-quiz/README.md)
- [视角提示 1.0.0](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.perspective-marks-1.0.0.moduplugin)
- [私密书籍 1.2.0](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.private-books-1.2.0.moduplugin)
- [文字整理 1.0.1](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.text-tools-1.0.1.moduplugin)
- [查词预处理 1.0.1](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.dictionary-transform-1.0.1.moduplugin)
- [网页稍后阅读 1.1.1](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.modu.web-clipper-1.1.1.moduplugin)
- [示例提示词包 1.1.1](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/com.example.prompt-pack-1.1.1.moduplugin)
- [SHA-256 校验](https://raw.githubusercontent.com/sobranie2406/modu-plugin/main/dist/SHA256SUMS)

GitHub 访问不畅时，可从 [Gitee 文件目录](https://gitee.com/sobranie2406/modu-plugin/tree/main/dist) 下载同名插件包；[新版签名目录镜像](https://gitee.com/sobranie2406/modu-plugin/raw/main/catalog-v2.json) 与 GitHub 保持一致。

## 使用

- **DeepSeek V4.1 词表**　启用后，在「AI 设置 → 费用控制 → 估算来源」选择「自动匹配」或「DeepSeek V4.1」。适用于模型名以 `deepseek-` 开头的模型。词表仅用于本地估算，实际费用以服务商账单为准。
- **私密书籍**：启用后，长按书籍选择「隐藏」；在插件详情查看、加入、移出或锁定书籍，并设置显示范围、导入规则和隐藏后锁定。设置和私密资料仅保存在本机。
- **示例提示词包**：启用摘要、追问与划词解释，在插件设置中调整语气、字数和原文引用，运行时使用当前设置。
- **查词预处理**：启用后自动参与查词，保留原词命中的结果；在插件设置中调整英语、法语和自定义正则规则。参见[规则示例](packages/dictionary-transform/README.md)。感谢 [@zhuhui-in](https://github.com/zhuhui-in) 提出的 [#83](https://github.com/sobranie2406/modureader/issues/83)。
- **网页稍后阅读**：打开插件详情中的同名动作，输入网址，获取正文后预览，再导出 Markdown 或加入书架。插件设置可选择保留作者、日期和图片链接；正文算法随插件独立更新，需要宿主支持 `article:extract`。

## 打包

使用 Python 3 打包已审核源码：

```sh
python3 scripts/pack.py
python3 -m unittest discover -s tests
```

网页稍后阅读的离线提取器使用锁定的构建依赖，Node.js 18+ 可重建：

```sh
npm ci --ignore-scripts
npm run build:web-clipper
node --test tests/test_*.mjs
```

依赖仅用于插件构建，产物为包内的 `extract.js`，运行时不加载远程代码。原始模块位于 `src/web-clipper/`；构建针对 Chrome 83 语法，并将 LinkeDOM 两处 `Array.at(0)` 改为等价索引访问。

审核后更新 `catalog.source.json` 的版本和校验值，再签名发布：

```sh
python3 scripts/sign_catalog.py --private-key /protected/path/plugin-catalog-2026-02.pem
```

签名私钥只保存在维护者本机，不上传仓库。源码、安装包、审核源清单和签名清单一并提交。

安装包与 `SHA256SUMS` 输出到 `dist/`。文件顺序、时间戳和权限固定，同一环境可重复生成相同的包。

## 脚本接口

每个 `scriptAction` 指定包内的 `.js` 文件，文件内容作为异步函数体执行，可使用 `await` 和 `return`。

- `input.selection`：所选文字。
- `input.context`：仅在动作声明 `scope: "context"` 时提供上下文。
- `input.settings`：本插件声明的普通设置，不含密钥。
- `input.book`：授权的书籍信息，不含文件路径。

`surface: "dictionary"` 的动作只接收查词文字与插件设置，返回 `{candidates: [...]}`，不调用宿主接口。`article:capture` 提供 `modu.articles.capture()`，打开由用户输入网址的采集页面。

`article:extract` 声明 `surface: "article"` 的离线动作，接收 `{html, url, plainText, settings, actionId}`，返回 `{title, markdown}`。正文识别、清理和转换都在插件内运行，不能调用宿主接口；宿主负责受控下载、预览和保存。

`bookAction` 是书籍长按菜单中的声明式动作，不执行 JavaScript。`privateLibrary.setPrivate` 声明加入或移出私密书籍，可用 `when` 指定显示条件、`lockAfterSetting` 读取同包开关；需要书籍菜单、私密管理与控制权限。旧包的 `privateLibrary.hide` 保持兼容。

`surface: "bookImport"` 的导入策略接收书籍摘要与插件设置，返回 `{private: true/false}`，不调用宿主接口。`enabledSetting` 可指定开关，关闭时不运行脚本。设备设置声明 `storage: "device"` 和 `settings:device`，不参与同步。

宿主只开放已声明并经用户授权的接口。插件不直接访问文件、数据库、账号密钥或阅读器页面。

现有提示词包仍沿用 `aiSkill`、`selectionAction` 格式；脚本使用 `scriptAction`，不改变旧包。
