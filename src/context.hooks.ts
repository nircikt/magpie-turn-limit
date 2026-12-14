/**
 * magpie-turn-limit — request-level automatic context compaction.
 *
 * Mirrors the semantics of the DSH bundle dsh-chat-turn-limit, but at the
 * magpie gateway request layer: count assistant messages in the outgoing
 * OpenAI-compatible messages array; when the N-th model request is about to
 * be sent, fold the older turns into one summary and keep the recent ones
 * verbatim. Folded messages are archived to a local JSON file so the
 * agent can recover the exact original text by path when needed.
 *
 * Safety rules (magpie hooks contract):
 *   - never change `model`, `stream`, `tools` or `tool_choice`; magpie rolls
 *     those back and marks the hook failed.
 *   - never cut between an assistant tool_calls message and its tool results.
 *   - default OFF: enable only when ctx.options.compressEnabled === true.
 *   - return undefined when nothing changed (no pointless body replacement).
 */

const DEFAULTS = {
  turnLimit: 100,
  retainTurns: 8,
  // Hard ceiling on the folded summary; keeps the placeholder small.
  summaryMaxChars: 1200,
  archiveEnabled: true,
  archiveRoot: "", // empty = ~/.config/magpie/magpie-turn-limit/archive
}


// ---- local archive -------------------------------------------------------
// Bun hooks may do I/O; a fold writes the exact originals once so the agent
// can recover details that the short summary cannot carry. Never store tokens.
import { createHash } from "node:crypto"
import { mkdirSync, existsSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

function archiveDir(ctx, opts) {
  if (opts.archiveRoot) return opts.archiveRoot
  try { return join(homedir(), ".config", "magpie", "magpie-turn-limit", "archive") }
  catch { return join(process.cwd?.() || ".", ".magpie-turn-limit-archive") }
}

function hashOf(text) { return createHash("sha256").update(text).digest("hex") }

/** Persist folded messages; idempotent by content hash. Returns path or null. */
function archiveFolded(ctx, opts, session, folded) {
  if (!opts.archiveEnabled) return null
  try {
    const payload = JSON.stringify({ session, at: new Date().toISOString(), messages: folded }, null, 2)
    const digest = hashOf(payload)
    const dir = join(archiveDir(ctx, opts), hashOf(String(session)).slice(0, 16))
    const file = join(dir, digest.slice(0, 20) + ".json")
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, payload, "utf8")
    }
    return { file, digest: digest.slice(0, 12) }
  } catch {
    return null // archiving is best-effort; never break the request
  }
}

function debugLog(ctx, opts, entry) {
  if (!opts.debug) return
  try {
    const dir = join(archiveDir(ctx, opts), "_debug")
    mkdirSync(dir, { recursive: true })
    const file = join(dir, "hook-" + new Date().toISOString().slice(0, 10) + ".jsonl")
    writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n", { flag: "a" })
  } catch { /* diagnostics must never break the request */ }
}

function positiveInt(value, fallback, min = 1) {
  return Number.isSafeInteger(value) && value >= min ? value : fallback
}

function optionsOf(ctx) {
  const raw = (ctx && typeof ctx.options === "object" && ctx.options) || {}
  return {
    turnLimit: positiveInt(raw.turnLimit, DEFAULTS.turnLimit),
    retainTurns: positiveInt(raw.retainTurns, DEFAULTS.retainTurns),
    summaryMaxChars: positiveInt(raw.summaryMaxChars, DEFAULTS.summaryMaxChars, 100),
    archiveEnabled: raw.archiveEnabled !== false,
    archiveRoot: typeof raw.archiveRoot === "string" && raw.archiveRoot ? raw.archiveRoot : DEFAULTS.archiveRoot,
    debug: raw.debug === true,
    // Contract trap: `!== false` would activate before the user sees a switch.
    enabled: raw.compressEnabled === true,
  }
}

/** Stable per-conversation key from ctx; never stores tokens. */
function sessionKey(ctx) {
  if (!ctx) return "global"
  const parts = [ctx.session, ctx.agent, ctx.caller]
  for (const part of parts) {
    if (part == null) continue
    if (typeof part === "string" && part) return `s:${part}`
    if (typeof part === "object") {
      for (const key of ["id", "sessionId", "name"]) {
        if (typeof part[key] === "string" && part[key]) return `s:${part[key]}`
      }
    }
  }
  return "global"
}

/** Count assistant model turns (tool-only assistant replies do not count). */
function assistantTurns(messages) {
  let count = 0
  for (const message of messages) {
    if (!message || message.role !== "assistant") continue
    const content = message.content
    const hasText = typeof content === "string" ? content.trim().length > 0
      : Array.isArray(content) && content.some((block) => block && block.type === "text" && String(block.text || "").trim())
    if (hasText || (Array.isArray(message.tool_calls) && message.tool_calls.length > 0)) count += 1
  }
  return count
}

/** Whether message i starts an assistant tool_calls group whose results are still ahead. */
function toolGroupEnd(messages, i) {
  const message = messages[i]
  if (!message || message.role !== "assistant" || !Array.isArray(message.tool_calls) || message.tool_calls.length === 0) return -1
  const ids = new Set(message.tool_calls.map((call) => call && call.id).filter(Boolean))
  if (ids.size === 0) return -1
  let j = i + 1
  while (j < messages.length && messages[j] && messages[j].role === "tool") {
    if (ids.has(messages[j].tool_call_id)) ids.delete(messages[j].tool_call_id)
    if (ids.size === 0) return j
    j += 1
  }
  return -1
}

/**
 * Choose the first index of the retained tail: never cut inside a tool group
 * and never leave a dangling tool result behind.
 */
function safeCut(messages, retainTurns) {
  // Walk from the end: one "turn" = one user message plus all replies and
  // tool results following it. Keep the newest retainTurns turns verbatim.
  let turns = 0
  let cut = messages.length
  for (let i = messages.length - 1; i >= 1; i -= 1) {
    if (messages[i] && messages[i].role === "user") {
      turns += 1
      if (turns >= retainTurns) { cut = i; break }
    }
  }
  if (cut <= 1 || cut >= messages.length - 1) return -1
  // Cut cannot split a tool group: move it back to the group start.
  for (let i = 0; i < cut; i += 1) {
    const end = toolGroupEnd(messages, i)
    if (end >= cut) { cut = i; break }
  }
  // Cut cannot land on a tool message (dangling result).
  while (cut < messages.length && messages[cut] && messages[cut].role === "tool") cut += 1
  return cut >= 2 && cut < messages.length ? cut : -1
}

function clip(text, max) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim()
  return clean.length <= max ? clean : clean.slice(0, max - 1) + "…"
}

function foldedMessage(messages, cut, turns, maxChars, archive) {
  const folded = messages.slice(1, cut)
  const parts = []
  for (const message of folded) {
    if (!message) continue
    const role = message.role || "?"
    if (role === "tool") continue
    const text = typeof message.content === "string" ? message.content
      : Array.isArray(message.content)
        ? message.content.map((b) => (b && b.type === "text" ? b.text : "")).join(" ")
        : ""
    if (text.trim()) parts.push(`${role}: ${clip(text, 160)}`)
  }
  const summary = clip(parts.join(" | "), maxChars)
  const markers = folded.length
  const restore = archive
    ? ` 已归档原文（SHA256:${archive.digest}）：${archive.file}；需要细节时用文件读取工具打开该路径。`
    : ""
  return {
    role: "assistant",
    content: `[上下文自动压缩] 已折叠 ${markers} 条较早消息 / ${turns} 次模型请求；最近原文完整保留。摘要：${summary || "（无可摘要正文）"}${restore}`,
  }
}

export async function onRequest(body, ctx) {
  if (!body || !Array.isArray(body.messages)) return undefined
  const opts = optionsOf(ctx)
  debugLog(ctx, opts, { stage: "enter", protocol: ctx && ctx.protocol, model: ctx && ctx.model,
    optionKeys: ctx && ctx.options ? Object.keys(ctx.options) : null, enabled: opts.enabled,
    turnLimit: opts.turnLimit, messages: body.messages.length })
  if (!opts.enabled) return undefined
  // Unknown protocol: leave alone rather than guess the message shape.
  // Real magpie sends "chat" (verified 2026-12-14 via debug log), newer
  // builds may say "openai-chat". Accept both; skip protocols whose message
  // shape differs (anthropic tool_result, responses API, ...).
  const protocol = ctx && typeof ctx.protocol === "string" ? ctx.protocol : ""
  const chatShaped = protocol === "" || protocol === "chat" || protocol === "openai-chat"
  if (!chatShaped) {
    debugLog(ctx, opts, { stage: "protocol-skip", protocol })
    return undefined
  }

  const messages = body.messages
  const turns = assistantTurns(messages)
  if (turns < opts.turnLimit) return undefined

  const cut = safeCut(messages, opts.retainTurns)
  if (cut < 0) return undefined

  const session = sessionKey(ctx)
  const archive = archiveFolded(ctx, opts, session, messages.slice(1, cut))
  debugLog(ctx, opts, { stage: "compress", turns, cut, archivePath: archive ? archive.file : null })
  const folded = foldedMessage(messages, cut, turns, opts.summaryMaxChars, archive)
  const next = { ...body, messages: [messages[0], folded, ...messages.slice(cut)] }
  // Deliberately NOT touching model/stream/tools/tool_choice: magpie rolls
  // those back and counts the hook as failed.
  return next
}