# Changelog

## 0.2.2

- 修复：真实 magpie 传 `ctx.protocol = "chat"`（不是 `openai-chat`），旧白名单把全部请求放行导致从不压缩。现在接受 `chat` / `openai-chat` / 空值，其余协议（anthropic 等）仍跳过。

## 0.2.1

- 新增 debug 选项：把 hooks 每次调用的 stage/protocol/options 写入 archive/_debug/hook-YYYY-MM-DD.jsonl，用于确认 magpie 是否真正加载并调用了本插件。

## 0.2.0

- 新增本地可逆归档：折叠前把完整原文写盘，摘要附绝对路径与 SHA256 短码，agent 可随时精确恢复。
- 幂等归档（内容 hash 复用）；归档失败降级纯摘要，不影响请求。
- 新增 archiveEnabled / archiveRoot 选项；6 个单测通过（含归档恢复验证）。

## 0.1.0

- 初始版本：magpie hooks 插件，N 轮请求级自动上下文压缩。
- 按会话计 assistant 模型回复数；阈值触发后保留 system + 最近 N 轮原文，折叠早期消息为摘要。
- 工具调用配对安全、未知协议放行、默认关闭需显式 compressEnabled:true。
- 5 个单测通过（node 实测）；行为验证保留最近 N 轮原文。