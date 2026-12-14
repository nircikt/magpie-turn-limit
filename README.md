# magpie-turn-limit

把 dsh-chat-turn-limit 的"N 轮自动压缩"搬到 magpie：所有经过 magpie 网关的 agent 都生效，按会话计轮次，达到阈值就折叠较早历史、最近原文完整保留。

## 与 DSH 原版的区别

| | dsh-chat-turn-limit | magpie-turn-limit |
|---|---|---|
| 作用层 | DSH 会话表面（agent/pre-step） | magpie 网关请求体（hooks.onRequest） |
| 压缩实现 | ctx.compaction.compactRegion() | 请求 messages 数组折叠成摘要 |
| 计数 | 表面 assistant/message 数 | 出站 messages 的 assistant 模型回复数 |
| 持久化 | 改 DSH 会话历史 | 只改发给上游的请求；宿主线历史不动 |
| 需重启 | 需 DSH 重启注册 bundle | hooks 插件即时生效 |

## 配置（magpie 插件 options）

默认不启用。必须在插件配置里显式打开：

- compressEnabled: true 才启用（契约坑：!== false 会在用户没看到开关时就生效）
- turnLimit: 触发压缩的模型请求次数，默认 100
- retainTurns: 保留最近几轮用户/助手原文，默认 8
- summaryMaxChars: 折叠摘要最大字符，默认 1200

## 安全约束

- 不动 model / stream / tools / tool_choice（magpie 会回滚并算失败）
- 不在 assistant tool_calls 与对应 tool 结果之间切分
- 保留 system 消息
- 只处理 openai-chat 协议；未知协议放行

## 安装

  magpie plugin add github:nircikt/magpie-turn-limit#<sha>