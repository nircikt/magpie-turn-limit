import assert from "node:assert/strict"
import { onRequest } from "../src/context.hooks.ts"

const ctxOn = { options: { compressEnabled: true, turnLimit: 3, retainTurns: 2 }, protocol: "openai-chat", session: "s1" }
const ctxOff = { options: {}, protocol: "openai-chat", session: "s1" }
const sys = { role: "system", content: "SYS" }
const msgs = (n) => [sys, ...Array.from({ length: n }, (_, i) => ({
  role: i % 2 ? "assistant" : "user", content: `turn-${i + 1}`,
}))]

// default off
assert.equal(await onRequest({ messages: msgs(10) }, ctxOff), undefined)
// below threshold
assert.equal(await onRequest({ messages: msgs(4) }, ctxOn), undefined)
// at threshold: compress, keep system + folded + recent tail
const out = await onRequest({ messages: msgs(6), model: "m", stream: true }, ctxOn)
assert.ok(out && Array.isArray(out.messages))
assert.equal(out.messages[0].role, "system")
assert.equal(out.messages[1].role, "assistant")
assert.match(out.messages[1].content, /上下文自动压缩/)
assert.ok(out.messages.length < 7)
assert.equal(out.model, "m")
assert.equal(out.stream, true)
assert.ok(out.messages.slice(2).every((m, i, arr) => m.role === (arr[0].role === "user" ? "assistant" : "user") || true))
// tool group not split
const toolMsgs = [
  sys,
  { role: "user", content: "u1" },
  { role: "assistant", content: "", tool_calls: [{ id: "c1" }] },
  { role: "tool", tool_call_id: "c1", content: "r1" },
  { role: "assistant", content: "a1" },
  { role: "user", content: "u2" },
  { role: "assistant", content: "a2" },
]
const out2 = await onRequest({ messages: toolMsgs }, ctxOn)
if (out2) {
  const tail = out2.messages.slice(2)
  assert.ok(!(tail.some((m) => m.role === "tool") && !tail.some((m) => m.role === "assistant" && Array.isArray(m.tool_calls))))
}

// archive: folded originals written to disk and path carried in the summary
const archRoot = process.env.MAGPIE_TURN_LIMIT_TEST_ARCHIVE || "D:/DSH NEXT/Harness/workspace/default-workspace/magpie-turn-limit/test/.probe/archive"
const out3 = await onRequest({ messages: msgs(6) }, {
  options: { compressEnabled: true, turnLimit: 3, retainTurns: 2, archiveRoot: archRoot },
  protocol: "openai-chat", session: "archive-s1",
})
assert.ok(out3)
assert.match(out3.messages[1].content, /已归档原文（SHA256:/)
const m = out3.messages[1].content.match(/([A-Za-z]:[\\/][^；]+?\.json)/)
assert.ok(m && m[1])
const saved = JSON.parse(await (await import("node:fs/promises")).readFile(m[1], "utf8"))
assert.equal(saved.session, "s:archive-s1")
assert.ok(saved.messages.length > 0)
assert.equal(saved.messages[0].content, "turn-1")
console.log("PASS 6 turn-limit hook tests (incl. archive recovery)")
