/**
 * magpie-turn-limit plugin entry.
 *
 * This is a hooks-only plugin: the real implementation lives in
 * src/context.hooks.ts (declared by package.json.magpie.hooks). The single
 * factory export keeps magpie's "one factory per plugin" rule intact and gives
 * instrumented tests a stable surface for defaults.
 */
export const MagpieTurnLimit = async () => ({
  _internal: {
    plugin: "magpie-turn-limit",
    version: "0.1.0",
    defaults: { turnLimit: 100, retainTurns: 8, summaryMaxChars: 1200 },
    hooks: "./src/context.hooks.ts",
  },
})