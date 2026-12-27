# 插件开发

当前宿主接口与入口约定见[默读插件开发规范](https://github.com/sobranie2406/modureader/blob/release/1.3.10/docs/development/plugin-development.md)。示例源码位于 `packages/`。

## 界面约定

- 统一入口为「设置 → 插件」，使用拼图图标；页面顶部的「启用插件」总开关管理正式插件与本机开发调试。
- 功能入口和设置放在插件页及对应详情中，不单独加入默读主设置。
- 书籍和阅读菜单只注册操作入口；未安装或未启用插件时不显示。
- 配置使用 manifest 的 `settings`；密码、文件和数据库操作由宿主接口处理。

书籍菜单动作使用 `bookAction`，`privateLibrary.setPrivate` 用 `private` 指定加入或移出、`when` 指定普通或私密书籍、`lockAfterSetting` 引用同包开关。需要 `ui:book-action`、`library:private` 和 `library:private-control`；该动作不执行脚本，宿主只处理用户选中的书籍。旧包的 `privateLibrary.hide` 继续兼容。

## 独立更新

- 插件功能原则上随插件独立更新，算法、网站适配、功能规则、依赖和配置放在插件包内。
- 插件负责完整的功能处理逻辑；宿主提供稳定、可复用的底层接口及隔离执行、权限和数据安全检查。只有缺少底层能力时才扩展，保留旧调用兼容，不按插件 ID 写功能分支。
- 插件可按实际需要声明权限与执行额度，经审核、用户确认和宿主能力协商后使用。
- 使用现有宿主能力的更新无需升级默读；新增宿主能力才要求更新应用。
- 证书、私钥、账号密钥、本机配置和用户资料不进包。默认设置在 manifest 中声明，实际设置由宿主保存。
- 每次发布增加插件版本号；源码、包内依赖、许可和审核记录一同更新，旧包保持原字节。

声明式提示词可直接使用 `{setting.<key>}`，运行时读取当前插件设置。例如 `{setting.tone}`、`{setting.quote_original}`、`{setting.max_words}`；设置键使用小写字母、数字和下划线，声明的配置应实际参与功能。

网页正文处理使用 `article:extract`：一个 `scriptAction` 声明 `surface: "article"`、`scope: "selection"`，接收原始 HTML、来源 URL、纯文本标记和插件设置，返回标题与 Markdown。该动作不能调用宿主接口；正文算法、清理规则和 HTML/Markdown 依赖均放在插件内。宿主只负责受控获取、隔离执行、预览和保存。

私密管理脚本可使用 `modu.privateLibrary.selectBooks({private: true/false})`，再对本次用户选择的 ID 调用 `setPrivate({bookIds, private, lockAfter})`。`open()`、`lock()` 保持兼容；`state()` 与 `updateOptions()` 提供已授权的本机状态和选项操作，PIN 与身份校验由宿主处理。

开书动作使用 `surface: "readerOpen"`，声明 `ui:reader-action`，用 `enabledSetting` 引用默认关闭的本机开关。阅读器恢复位置后运行一次。可使用已授权的 GET 请求、进度读写、插件存储读取及权限查询。

导入策略使用 `scriptAction` 的 `surface: "bookImport"`、`scope: "selection"`，声明 `library:private-policy`。输入为 `{book: {id, title, author, format}, settings, actionId}`，返回 `{private: true/false}`，不允许调用宿主接口。`enabledSetting` 引用同包 toggle，关闭时跳过脚本；规则在插件中处理，保存和同步隔离由宿主执行。

本机设置声明 `storage: "device"` 并申请 `settings:device`。私密选项可用 toggle 绑定 `privateLibrary.privateOnly`、`privateLibrary.autoImport` 或 `privateLibrary.lockAfterHide`，另需 `library:private-control` 与 `library:private`。绑定沿用已有本机值，设置不进入同步或外发备份。

## 实机调试

支持开发调试的默读版本，在「插件」页提供默认关闭的「开发者调试」。导入本机 `.moduplugin` 或 ZIP，查看权限和文件指纹并确认后加载；修改后重新加载，再运行和查看日志。

`manifest.json` 放在包的根目录；有默读源码时可用 `dart run scripts/dev/pack_plugin.dart <插件目录> [输出目录]` 打包。书籍操作和笔记保存到真实书架、阅读入口测试。

本轮调试支持 `scriptAction`、`bookAction` 和声明式 `ai:tokenizer`。`aiSkill`、`selectionAction` 等写入正式配置的贡献暂不在调试会话加载，混合包会明确拒绝；可先用清单和打包测试校验，再提交审核。

调试包、配置、信任和日志只属于本机会话，不参与同步或备份。关闭或重启后不继续运行；正式插件的同名 ID 不能被调试包覆盖。调试使用与正式脚本相同的权限和执行限制。

声明式 Tokenizer 使用 `ai:tokenizer` 能力与贡献类型，`tokenizers` 中声明 `name`、`models`（支持 `*` 通配）、`vocab`（包内已存在的 `.tiktoken` 文件相对路径）与 `encoding`。词表随插件包分发，由宿主内置 BPE 引擎读取，不执行插件脚本。

| 打包限制 | 普通插件 | 含已声明词表的插件 |
| --- | --- | --- |
| 普通文件（含未声明的词表） | 1 MiB | 1 MiB |
| 已声明的 `.tiktoken` 词表 | — | 每个 16 MiB |
| 解压总量（含自动补入的 `LICENSE`） | 20 MiB | 64 MiB |
| 最终 ZIP 包 | 5 MiB | 32 MiB |

两类插件的 `manifest.json` 均不得超过 64 KiB。仅声明能力或添加同名后缀不会提高限额。

## 提交审核

1. 为插件使用独立 ID，声明最低应用版本、贡献和实际需要的权限。
2. 检查导入、运行、取消、重载、停用和卸载；私密数据不能进入同步或外发备份。
3. 提交源码、许可证、说明和测试。审核通过后，维护者更新文件清单、打包并签名上架。

本机调试不授予正式信任。普通下载安装只接受官方审核签名；GitHub 与 Gitee 镜像中的目录和包应保持相同指纹。已发布版本的文件不可替换，修改后增加版本号。
