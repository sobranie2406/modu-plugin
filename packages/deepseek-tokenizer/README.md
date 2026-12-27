# DeepSeek V4.1 Tokenizer

为 `deepseek-*` 模型提供由 DeepSeek V4.1 官方数据转换的 BPE 词表，
在本机估算 Token 用量与费用。安装并启用后，在「AI 设置 → 费用控制 →
估算来源」选择「自动匹配」或「DeepSeek V4.1」即可启用；未匹配或词表不可用时
自动回退到软件自带估算。

## 内容

- `manifest.json`：插件清单（能力 `ai:tokenizer`，匹配 `deepseek-*`）
- `assets/deepseek-v4.1.tiktoken`：由官方 V4.1 tokenizer 转换的词表（127,997 条，约 2.05 MB）
- `LICENSE`：DeepSeek 的 MIT 许可声明（Copyright (c) 2023 DeepSeek）

## 词表来源与转换

- 来源：`deepseek-ai/deepseek-recipe` 仓库 `static/tokenizers/v41/tokenizer.json`
  （对应上游 `deepseek-ai/DeepSeek-V4-Flash-Vision-Exp`，MIT）
- 源文件 SHA-256：`81f64d1248a68ce3663e07ab3ee48b851e5df0e32d27cb98e4c9a268151e8d99`
- 转换后的词表 SHA-256：`54a75564c4f651eacebacef63a1101d5cb505fa0398b709b0ab929f11e713e49`
- 转换方式：ByteLevel BPE 反转映射得到字节序列；单字节 0–255 为 rank 0–255，
  `merges` 列表顺序转为 rank 256+i（合并优先级与 HuggingFace `tokenizers` 一致）
- 预分词由默读宿主实现。当前宿主使用通用预分词规则，`encoding: deepseek-v4.1`
  标识词表版本。中英文混排、标点、空白及长文本的计数可能与服务商结果不同。

## 限制

- 仅用于本地 Token 与费用估算与显示，实际计费以服务商上报为准
- 匹配模型名 `deepseek-*`（如 `deepseek-flash`、`deepseek-chat`、`deepseek-reasoner`）
- 特殊控制 token（如 `<｜begin▁of▁sentence｜>`）未纳入计数
- 需要支持 `ai:tokenizer` 的默读 1.3.19 或更高版本
- 词表以独立插件形式分发，不随默读主仓库提交
