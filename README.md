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
- archiveEnabled: 折叠前把完整原文归档到本地 JSON，默认 true；关闭后只有摘要
- archiveRoot: 自定义归档根目录，默认 ~/.config/magpie/magpie-turn-limit/archive

## 安全约束

- 不动 model / stream / tools / tool_choice（magpie 会回滚并算失败）
- 不在 assistant tool_calls 与对应 tool 结果之间切分
- 保留 system 消息
- 只处理 openai-chat 协议；未知协议放行

## 可读回的归档

折叠发生前，插件把被移出的完整 messages 写到
  ~/.config/magpie/magpie-turn-limit/archive/<会话hash>/<内容hash>.json
摘要里会附绝对路径和 SHA256 短码。模型需要早期细节时，用文件读取工具打开该路径即可精确恢复——不会"永久忘记"，只是默认不带在上下文里。

同一批内容重复折叠时按 hash 复用归档文件，不会每轮重复写盘；归档失败会降级成纯摘要，不阻断请求。

## 安装

  magpie plugin add github:nircikt/magpie-turn-limit#<sha>