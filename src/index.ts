#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { memorySkillFiles, SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import {
  runCursor as runCli, EXPLORE_MODEL, EXPLORE_EFFORT, IMAGE_MODEL, DEFAULT_TIMEOUT_MS, budgetNote, evidenceNote, denyNote,
  formatSessionHandle, parseSessionHandle, hasEngine, resolveTier, resolveFastTier, FAST_CANDIDATES,
  resolveDelegate, runWithReserve, isDefaultTierEngine, withTerseStyle, LEVELS, legacyLevel,
  raceFirstSuccess, CURSOR_ENABLED, sandboxPreflight, resolveReadTool, resolveRunFiltered,
  lookupKeyringSecret, OPENROUTER_KEYRING_ATTRS, engineSwitchLine,
  ProcessError, QuotaError,
  type SkippedEngine,
  type CliResult, type Engine, type Level, type RunOpts, type FallbackFailure,
} from "./cli.js";
import { resolveAgent } from "./agents.js";
import {
  isFullFileRequest, readSlicePrompt, runFilteredPrompt, explorePrompt, webLookupPrompt,
  generateImagePrompt, generateImageGrokPrompt, fanOutArbiterPrompt,
  appendDelegateRiskHint,
  appendTinyTaskHint,
  type FanOutWorkerOutput,
} from "./prompts.js";
import {
  USAGE_LOG, buildFormatRun, aggregateWorkerUsage, renderWorkerUsage, logDecision, logRating, logUsage, readUsage, aggregate, engineHealthReport, classifyOutcome, QUOTA_WINDOW_MS,
  buildHealthResetEntries, logHealthResets, renderEngineHealth, type EngineHealthReport,
  ratingStats, renderRatingStats,
  type TierReceipt, type UsageRun,
} from "./usage.js";
import { scrubSecrets } from "./scrub.js";
import {
  askJev, JEV_MODEL, JEV_FANOUT_ENABLED, JEV_FANOUT_THRESHOLD, JEV_SHADOW_ENABLED, JEV_VERIFY_ENABLED,
  resolveOpenRouterKey, type AskJevParams,
} from "./jev.js";
import {
  fanOutAgreementText, footerSession, runFanOutConsensusGate, withDelegateShadow, withDelegateVerify,
} from "./jevDecisions.js";
import {
  CLAUDE_MD_BOOT_SYNC, CLAUDE_MD_PATH, nodeClaudeMdFs, PACKAGE_VERSION, renderPolyagentBlock, syncClaudeMd, tierLine, AA_LINE,
} from "./claudeMd.js";
import { delegationReport, renderDelegationReport } from "./delegationReport.js";
import { alwaysLoadMeta, resolveProfile } from "./profile.js";
import { nodeSkillFs, renderPolyagentSkill, SKILL_BOOT_SYNC, SKILL_NAME, SKILL_ROOTS, syncSkill } from "./skill.js";

const PROCESS_ENV = process.env;
const PROFILE = resolveProfile(PROCESS_ENV.POLYAGENT_PROFILE);
// POLYAGENT_TINY_GUARD=off/0/false/no desliga o aviso de tarefa minúscula no delegate.
const TINY_GUARD_ENABLED = !/^(0|false|off|no)$/i.test(PROCESS_ENV.POLYAGENT_TINY_GUARD?.trim() ?? "");
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Só o acerto fica em cache: um chaveiro trancado agora pode estar destravado na próxima decisão.
let keyringKey: string | undefined;
function openRouterKeyFromKeyring(): string | undefined {
  keyringKey ??= lookupKeyringSecret(OPENROUTER_KEYRING_ATTRS);
  return keyringKey;
}

function askInternalJev(params: AskJevParams) {
  const key = resolveOpenRouterKey(PROCESS_ENV, (path) => readFileSync(path, "utf8"), openRouterKeyFromKeyring);
  return askJev(params, { fetch: (url, init) => globalThis.fetch(url, init), key });
}

// POLYAGENT_JEV_VERIFY: grava um veredito shadow sobre o resultado de delegate.
function verifyingWorker<T>(work: () => Promise<T>, prompt: string): () => Promise<T> {
  return JEV_VERIFY_ENABLED
    ? () => withDelegateVerify(work, prompt, { ask: askInternalJev, log: logDecision, sessionOf: footerSession })
    : work;
}

// Params de roteamento compartilhados.
const routing = {
  cwd: z.string().optional().describe("Absolute project path; defaults to server cwd."),
  model: z.string().optional().describe("Engine-specific model override."),
  effort: z.string().optional().describe("Reasoning effort override."),
};

// Preserve the v1 advertised object shape while Zod continues to strip unknown keys on calls.
// MCP supplies the JSON Schema dialect, so a per-tool $schema adds only fixed cost.
function inputObject<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.object(shape).meta({ additionalProperties: false, $schema: undefined });
}

// Persona especializada, resolvida no host por resolveAgent. Compartilhada por delegate.
const agentSchema = z.union([
  z.string(),
  inputObject({ prompt: z.string(), name: z.string().optional(), model: z.string().optional() }),
  inputObject({ skill: z.string() }),
]);
// Comandos bloqueados no sandbox. Só delegate, fora do `routing`.
const denySchema = z.array(z.string());

/** Registra a tentativa codex uma única vez, inclusive quando o retry também falha. */
async function runCursor(opts: RunOpts): Promise<CliResult> {
  try {
    const result = await runCli(opts);
    logFallbackAttempt(opts, result.fallbackFrom);
    return result;
  } catch (err) {
    logFallbackAttempt(opts, (err as Partial<FallbackFailure> | null)?.fallbackFrom);
    throw err;
  }
}

function logFallbackAttempt(opts: RunOpts, attempt: CliResult["fallbackFrom"]): void {
  if (!attempt) return;
  // Sem sessionId: o join de rate pertence exclusivamente à engine que respondeu.
  logUsage(opts.tool ?? "delegate", 0, undefined, {
    engine: attempt.engine, outcome: "failure", durationMs: attempt.durationMs,
    model: opts.model, effort: opts.effort, error: attempt.stderr,
    ...(attempt.workerQuota ? { workerQuota: attempt.workerQuota } : {}),
  });
}

/** Modelo/esforço do codex não descrevem o default usado pela engine do retry. */
function actualRunMetadata(
  engine: Engine, actual: Engine | undefined, metadata?: Pick<UsageRun, "model" | "effort">,
): UsageRun {
  return actual && actual !== engine ? { engine: actual } : { model: metadata?.model, effort: metadata?.effort, engine };
}

function failedRun(
  error: unknown, engine: Engine, durationMs: number, metadata?: Pick<UsageRun, "model" | "effort">,
): UsageRun {
  const failure = error as Partial<FallbackFailure> | null;
  const workerQuota = error instanceof ProcessError || error instanceof QuotaError ? error.workerQuota : undefined;
  return {
    ...actualRunMetadata(engine, failure?.engine, metadata),
    outcome: classifyOutcome(error),
    durationMs,
    ...(workerQuota ? { workerQuota } : {}),
  };
}

/**
 * Formata o resultado do Cursor: passa o texto pelo egress scrubber (scrubSecrets) antes do footer
 * de session_id, loga os chars devolvidos ao contexto (custo real) e — quando algo foi redigido —
 * loga também um evento "blocked_exfil". `tier` (opcional) carrega o tier-integrity receipt de
 * quem chamou o resolver (delegate); tools sem tier omitem.
 */
function format(
  tool: string,
  res: CliResult,
  tier?: TierReceipt,
  run?: UsageRun,
  skipped?: SkippedEngine[],
  usageAlreadyLogged = false,
): { content: { type: "text"; text: string }[] } {
  const sessionHandle = res.engine && res.sessionId
    ? formatSessionHandle(res.engine, res.sessionId)
    : res.sessionId;
  const footer = res.sessionId
    ? `\n\n---\nsession_id: ${sessionHandle} (pass to follow_up to continue; grade it with rate(session_id, score 1-5))`
    : "";
  const { text: scrubbed, redacted } = scrubSecrets(res.text);
  const selectedEngine = res.engine ?? run?.engine;
  const switchLine = selectedEngine ? engineSwitchLine(selectedEngine as Engine, skipped) : "";
  const text = scrubbed + (switchLine ? `\n${switchLine}` : "") + footer;
  const actualRun = res.fallbackFrom
    ? { ...(run ?? { outcome: "success" as const }), engine: res.engine, model: undefined, effort: undefined }
    : run;
  logUsage(tool, text.length, tier, buildFormatRun(res, actualRun, sessionHandle, usageAlreadyLogged));
  if (redacted) logUsage("blocked_exfil", text.length);
  return { content: [{ type: "text", text }] };
}

/** Saúde atual das engines a partir do log. I/O + Date.now() ficam aqui — os resolvers permanecem puros. */
function currentEngineHealth(): EngineHealthReport {
  // O teto acompanha o budget real: sucesso dentro do timeout não deve parecer engine quebrada só por latência.
  // Janela curta (30 min) pra failure/timeout; janela longa (QUOTA_WINDOW_MS) pra cota — ver usage.ts.
  return engineHealthReport(readUsage(), Date.now(), 30 * 60 * 1000, DEFAULT_TIMEOUT_MS, QUOTA_WINDOW_MS);
}

/**
 * Roda o worker e anexa engine/outcome/durationMs no log — inclusive em falha/timeout, senão o
 * computeEngineHealth nunca vê os negativos. Rejeita de novo após logar.
 */
async function formatRun(
  tool: string,
  engine: Engine,
  work: () => Promise<CliResult>,
  receipt?: TierReceipt,
  metadata?: Pick<UsageRun, "model" | "effort">,
  skipped?: SkippedEngine[],
): Promise<{ content: { type: "text"; text: string }[] }> {
  const started = Date.now();
  try {
    const res = await work();
    return format(tool, res, receipt, {
      ...actualRunMetadata(engine, res.engine, metadata),
      outcome: "success",
      durationMs: Date.now() - started - (res.fallbackFrom?.durationMs ?? 0),
    }, skipped);
  } catch (err) {
    const durationMs = Date.now() - started - ((err as Partial<FallbackFailure> | null)?.fallbackFrom?.durationMs ?? 0);
    logUsage(tool, 0, receipt, failedRun(err, engine, durationMs, metadata));
    throw err;
  }
}

/** Registra cada worker do fan_out, inclusive os que não vencem a corrida. */
async function runFanOutWorker(
  prompt: string,
  cwd: string | undefined,
  level: Level,
  tier: { engine: Engine; model?: string; effort?: string; skipped?: SkippedEngine[] },
): Promise<{ level: Level; tier: typeof tier; res: CliResult }> {
  return runWithReserve(level, {
    prompt, cwd, engine: tier.engine, model: tier.model, effort: tier.effort, force: true, tool: "fan_out",
  }, async (opts, note) => {
    const attempt = { ...tier, engine: opts.engine!, model: opts.model, effort: opts.effort };
    const started = Date.now();
    const receipt = { requestedLevel: level, matchedRequest: isDefaultTierEngine(level, attempt.engine) };
    try {
      const output = await runCursor(opts);
      const res = note ? { ...output, text: `${output.text}\n${note}` } : output;
      const sessionId = res.sessionId
        ? formatSessionHandle(res.engine ?? attempt.engine, res.sessionId)
        : undefined;
      logUsage("fan_out", 0, receipt, buildFormatRun(output, {
        ...actualRunMetadata(attempt.engine, res.engine, attempt),
        outcome: "success",
        durationMs: Date.now() - started,
      }, sessionId));
      return { level, tier: attempt, res };
    } catch (err) {
      logUsage("fan_out", 0, receipt, failedRun(err, attempt.engine, Date.now() - started, attempt));
      throw err;
    }
  });
}

function createPolyagentServer(): McpServer {
  const server = new McpServer(
    { name: "polyagent-mcp", version: "0.5.0" },
    {
      instructions:
        "Route known code slices to read_slice, codebase search and mapping to explore, noisy commands to run_filtered, and web or docs lookup to web_lookup. " +
        "Prefer polyagent over native Read, Grep, WebSearch, or Bash for pure reading, locating, web lookup, and grunt work. " +
        "Use native Read only when you are about to edit that file. " +
        "Use delegate for self-contained implementation, commits, PRs, multi-file edits, build fixes, and code review. " +
        "For medium or larger tasks (several functions plus tests or a batch), delegate the full task before reading or exploring. " +
        "For a tiny or one-line fix, do it yourself. See delegate.level. Low/middle cover most work. High is expensive. " +
        "Get independent second opinions, compare 2+ approaches, or cross-check a risky verdict with fan_out (mode consensus). " +
        "polyagent spawns the engine CLIs itself. An MCP server named \"codex\" failing to connect says nothing about polyagent. " +
        "Workers have no MCP servers or browser. Pass a subagent with agent: '<name>', an inline persona with agent: { prompt }, " +
        "or a skill with agent: { skill: 'plugin:name' } (its folder is mounted read-only). " +
        "Only steps that need an MCP server or a browser stay with you. Delegate the rest. Reserve native subagents for specialized host tools. " +
        "Worker tools return a session_id for follow_up. decide returns structured JSON. Results can be graded with rate.",
    },
  );

  server.registerTool(
    "delegate",
    {
      _meta: alwaysLoadMeta(PROFILE, "delegate"),
      description:
        "Delegate a task to a headless coding-agent CLI — the cheap/fast worker with full tool access (read, edit, shell) in cwd. As the orchestrator, offload grunt-work here instead of spending your own expensive tokens: commits, opening/updating PRs, writing tickets/comments, small mechanical or 2-line edits, running a build/test and fixing it, and routine implementation. See delegate.level; pick the lowest level that can do the job. Low/middle cover most work. High is expensive. Give a complete, self-contained instruction — the worker does not see your context. See the polyagent skill for engine overrides, agent handoff and deny rules.",
      inputSchema: inputObject({
        prompt: z.string().describe("The complete task prompt for the worker agent."),
        level: z.preprocess(legacyLevel, z.enum(LEVELS))
          .describe(`Required difficulty name, a quoted JSON string: "low", "middle" or "high" ({"level": "<name>"}; a bare low, middle or high without quotes is invalid JSON and the call fails before reaching the server). ${tierLine()}. ${AA_LINE}. Low/middle cover most work. High is expensive and runs on codex; its reserve shares the Claude Code host subscription; use high after a cheaper level failed or for hard debugging, cross-file impact, or a costly review.`),
        engine: z
          .string()
          .optional()
          .describe("Override the level's engine (codex|grok|claude|cursor|opencode|kimi|muse); a different engine uses its own model and effort defaults."),
        agent: agentSchema.optional().describe("Pass an agent name, inline { prompt }, or { skill: 'plugin:name' } with a read-only skill folder."),
        deny: denySchema.optional().describe("Block matching commands (exit 126); guardrail, not a security boundary; requires bwrap."),
        timeout_ms: z
          .number()
          // Zod 4's .int() rejects integers outside the safe range. Zod 3 accepted them.
          .refine(Number.isInteger, "Expected integer, received float")
          .positive()
          .meta({ type: "integer" })
          .optional()
          .describe("Max wall-clock ms for this delegation. Default 1800000 (30 min). Raise for unusually long build-heavy tasks."),
        ...routing,
      }),
    },
    // Sem override, o nível escolhe engine+modelo+effort (resolveTier); engine explícita passa por
    // resolveDelegate. force: no sandbox o $HOME isolado tira o "trusted" do cursor-agent e todo
    // shell é rejeitado sem --force; grok/codex/opencode auto-aprovam por args.
    // `model`/`effort` explícitos do chamador ainda sobrepõem o tier quando aplicável.
    async ({ prompt, level, engine: engineParam, agent, deny, timeout_ms, cwd, model, effort }) => {
      const tier = resolveDelegate(
        level,
        { engine: engineParam, model, effort },
        hasEngine,
        CURSOR_ENABLED,
        currentEngineHealth(),
      );
      // Resolve o agent no host (fora do sandbox): a persona vira string injetada por engine. O `model`
      // do frontmatter é advisory — o `model` explícito e o do tier vencem.
      const resolved = agent ? resolveAgent(agent, cwd ?? process.cwd()) : undefined;
      // O helper envolve formatRun por tentativa: a cota do titular fica registrada e a reserva
      // ganha seu próprio receipt, sem logar de novo a mesma falha fora do helper.
      const work = () => runWithReserve(level, {
        prompt: prompt + budgetNote(timeout_ms ?? DEFAULT_TIMEOUT_MS) + evidenceNote() + denyNote(deny),
        cwd,
        engine: tier.engine,
        model: tier.model,
        effort: tier.effort,
        agentPrompt: withTerseStyle(resolved?.prompt),
        roBinds: resolved?.mountRo ? [resolved.mountRo] : undefined,
        deny,
        force: true,
        timeoutMs: timeout_ms,
        tool: "delegate",
      }, (opts, note) => formatRun(
        "delegate",
        opts.engine!,
        async () => {
          const res = await runCursor(opts);
          const text = appendTinyTaskHint(appendDelegateRiskHint(res.text, level), prompt, TINY_GUARD_ENABLED);
          return { ...res, text: note ? `${text}\n${note}` : text };
        },
        { requestedLevel: level, matchedRequest: isDefaultTierEngine(level, opts.engine!) },
        { model: opts.model, effort: opts.effort },
        tier.skipped,
      ), engineParam !== undefined);
      const verified = verifyingWorker(work, prompt);
      return JEV_SHADOW_ENABLED
        ? withDelegateShadow(verified, prompt, level, { ask: askInternalJev, log: logDecision, sessionOf: footerSession })
        : verified();
    },
  );

  server.registerTool(
    "explore",
    {
      _meta: alwaysLoadMeta(PROFILE, "explore"),
      description:
        `Read-only codebase exploration, the cheap Explore. Prefer this over spawning the Explore subagent for locating/mapping code: Codex uses ${EXPLORE_MODEL} with explicit ${EXPLORE_EFFORT} effort by default (override with POLYAGENT_EXPLORE_EFFORT), keeps file dumps out of your context, and returns only the conclusion plus concrete file:line references. Three modes: (a) \`question\` alone → broad fan-out search across the repo (follows naming conventions, checks multiple locations) returning file:line refs; (b) \`question\`+\`files\` → scoped answer about those files; (c) neither → a general project map. It LOCATES, it does not review/audit — use a Task subagent for judgment.`,
      inputSchema: inputObject({
        question: z
          .string()
          .optional()
          .describe("What you want to know. Alone: a fan-out search (e.g. 'where is X defined', 'all call sites of Y'). With `files`: a question about them. Omit entirely for a general map."),
        files: z
          .array(z.string())
          .optional()
          .describe("Optional file paths to scope the exploration to (relative to cwd or absolute)."),
        breadth: z
          .enum(["medium", "thorough"])
          .optional()
          .describe("How wide to sweep on a fan-out search (no `files`). 'thorough' chases every plausible location/naming convention. Default 'medium'."),
        engine: z
          .string()
          .optional()
          .describe("Override the engine (codex|grok|claude|cursor|opencode|kimi|muse); non-Codex needs the sandbox."),
        ...routing,
      }),
    },
    async ({ question, files, breadth, cwd, model, effort, engine: engineParam }) => {
      const { prompt, mode } = explorePrompt(question, files, breadth);
      // read-only (mode) com modelo+effort explícitos no codex por default. O worker localiza/mapeia sem editar.
      const health = currentEngineHealth();
      const { engine, model: auxModel, effort: auxEffort, skipped } = resolveReadTool(
        "explore", { engine: engineParam, model, effort }, process.env, hasEngine, CURSOR_ENABLED, health,
      );
      return formatRun(
        "explore",
        engine,
        () => runCursor({ prompt, cwd, engine, model: auxModel, effort: auxEffort, mode, agentPrompt: withTerseStyle(), tool: "explore", health }),
        undefined,
        { model: auxModel, effort: auxEffort },
        skipped,
      );
    },
  );

  server.registerTool(
    "read_slice",
    {
      // Deferred desde 2026-11-16: Read com offset/limit devolve o mesmo texto sem espera (research/2026-11-16-ferramentas-de-leitura.md).
      description:
        `Read-only surgical read: the worker reads the given file(s) and returns ONLY the code relevant to \`want\` (exact lines with file:line), never the whole file. On Codex, the default is ${EXPLORE_MODEL} with explicit ${EXPLORE_EFFORT} effort (override with POLYAGENT_EXPLORE_EFFORT). Full-file/verbatim dump requests are refused by design and enforced before the worker is spawned. Use instead of Read when you need a specific function/section from large files — the full file never enters your context.`,
      inputSchema: inputObject({
        files: z.array(z.string()).min(1).describe("File paths to read from (relative to cwd or absolute)."),
        engine: z
          .string()
          .optional()
          .describe("Engine override for this call: 'codex', 'grok', 'claude', 'opencode', 'kimi', 'muse' or 'cursor'. Beats POLYAGENT_READ_SLICE_ENGINE. When omitted, uses the FAST_CANDIDATES cascade, skipping unhealthy/quota-exhausted engines (codex POLYAGENT_EXPLORE_MODEL + POLYAGENT_EXPLORE_EFFORT, then Claude Haiku 5.5 medium, then OpenRouter mercury-2); read_slice is read-only: a non-codex engine needs the sandbox on."),
        want: z.string().describe("What to extract, e.g. 'the login handler and its imports'."),
        ...routing,
      }),
    },
    async ({ files, want, cwd, model, effort, engine: engineParam }) => {
      if (isFullFileRequest(want)) {
        return format("read_slice_refused", {
          text: [
            "read_slice refuses full-file dumps by design.",
            "The cost is paid twice: once by the worker reading the whole file, and again by the caller receiving the whole dump — exactly the waste read_slice exists to avoid.",
            `Requested file(s): ${files.join(", ")}.`,
            "If this was a narrow request misclassified by the heuristic, retry with `want` naming the specific symbol or section.",
            "To locate or understand a specific part, use explore(question, files). Use native Read only when you are about to edit the file.",
          ].join(" "),
        });
      }
      const health = currentEngineHealth();
      const { engine, model: auxModel, effort: auxEffort, skipped } = resolveReadTool(
        "read_slice", { engine: engineParam, model, effort }, process.env, hasEngine, CURSOR_ENABLED, health,
      );
      return formatRun(
        "read_slice",
        engine,
        () => runCursor({ prompt: readSlicePrompt(files, want), cwd, engine, model: auxModel, effort: auxEffort, mode: "ask", agentPrompt: withTerseStyle(), tool: "read_slice", health }),
        undefined,
        { model: auxModel, effort: auxEffort },
        skipped,
      );
    },
  );

  server.registerTool(
    "run_filtered",
    {
      _meta: alwaysLoadMeta(PROFILE, "run_filtered"),
      description:
        "Run a shell command via the coding-agent worker and get back ONLY the relevant lines/summary — semantic filtering of huge output (build/test/log). Complements mechanical filters: use when the noise needs judgment to strip. The default cascade is codex GPT-6 Luna medium, then Claude Haiku 5.5 medium (both subscriptions); OpenRouter mercury-2 is only reached when both are missing, quota-exhausted or unhealthy, so the pay-per-token cost is a late fallback. The full output stays on the worker's side.",
      inputSchema: inputObject({
        command: z.string().describe("The exact shell command to run."),
        engine: z
          .string()
          .optional()
          .describe("Override the engine (codex|grok|claude|cursor|opencode|kimi|muse)."),
        want: z.string().optional().describe("What matters in the output, e.g. 'only failing tests'. Omit for meaningful-signal-only."),
        ...routing,
      }),
    },
    async ({ command, want, cwd, model, effort, engine: engineParam }) => {
      // sem mode → bypass total: rodar o comando (que pode escrever) É o propósito do tool.
      // force mantém a paridade quando o fallback é cursor. O worker filtra o output por relevância.
      // Default = cascata FAST_CANDIDATES (resolveFastTier); param/env ainda vencem.
      const health = currentEngineHealth();
      const { engine, model: auxModel, effort: auxEffort, skipped } = resolveRunFiltered(
        { engine: engineParam, model, effort },
        process.env,
        hasEngine,
        CURSOR_ENABLED,
        health,
      );
      return formatRun(
        "run_filtered",
        engine,
        () => runCursor({ prompt: runFilteredPrompt(command, want), cwd, engine, model: auxModel, effort: auxEffort, force: true, agentPrompt: withTerseStyle(), tool: "run_filtered", health }),
        undefined,
        { model: auxModel, effort: auxEffort },
        skipped,
      );
    },
  );

  server.registerTool(
    "web_lookup",
    {
      _meta: alwaysLoadMeta(PROFILE, "web_lookup"),
      description:
        `Delegate a web/documentation lookup to Codex/${EXPLORE_MODEL} with real web search and explicit ${EXPLORE_EFFORT} effort by default (override with POLYAGENT_EXPLORE_EFFORT; Claude Haiku 5.5 medium when codex is out): library docs, API references, error messages, current versions. Cheap way to fetch info newer than your training data.`,
      inputSchema: inputObject({
        query: z.string().describe("What to look up on the web."),
        engine: z
          .string()
          .optional()
          .describe("Override the web-search engine with Codex or Claude."),
        ...routing,
      }),
    },
    async ({ query, cwd, model, effort, engine: engineParam }) => {
      // read-only (mode:'ask' → filesystem intocado) + web:true liga a busca web do codex
      // (-c tools.web_search=true). approval_policy=never evita pendurar em headless.
      const health = currentEngineHealth();
      const { engine, model: auxModel, effort: auxEffort, skipped } = resolveReadTool(
        "web_lookup", { engine: engineParam, model, effort }, process.env, hasEngine, CURSOR_ENABLED, health,
      );
      return formatRun(
        "web_lookup",
        engine,
        () => runCursor({ prompt: webLookupPrompt(query), cwd, engine, model: auxModel, effort: auxEffort, mode: "ask", web: true, agentPrompt: withTerseStyle(), tool: "web_lookup", health }),
        undefined,
        { model: auxModel, effort: auxEffort },
        skipped,
      );
    },
  );

  server.registerTool(
    "fan_out",
    {
      // Schemas deferidos perdem adoção, o mesmo problema que levou as core a alwaysLoad.
      _meta: alwaysLoadMeta(PROFILE, "fan_out"),
      description:
        "Use for independent second opinions, comparing 2+ approaches/designs/options/alternatives, cross-checking a risky verdict before acting (mode:'consensus'), or broad research that splits into independent parts. Do not use for simple lookups, single-file edits, or tightly coupled sequential work: it runs several workers and costs several times a single delegate. See delegate.level. Start with low/middle, which cover most work; add high only after a cheaper consensus disagreed or for a costly verdict. High is expensive. It returns a compact digest; mode:'race' returns the first success, while mode:'consensus' compares all outputs and returns agreement/disagreement plus worker session_ids for follow_up.",
      inputSchema: inputObject({
        prompt: z.string().describe("The task prompt sent identically to every worker."),
        levels: z
          .array(z.preprocess(legacyLevel, z.enum(LEVELS)))
          .min(2)
          .describe("Which named delegate levels to fan out to: low, middle, high. One worker per entry, at least two; repeats are allowed (e.g. [\"low\",\"low\",\"low\"]) to sample the same model N times."),
        mode: z
          .enum(["race", "consensus"])
          .default("race")
          .describe("'race': return the first successful worker's result, skip the rest. 'consensus': wait for all, then return an arbiter digest + all session_ids."),
        ...routing,
      }),
    },
    async ({ prompt, levels, mode, cwd }) => {
      const health = currentEngineHealth();
      const tiers = levels.map((level) => ({ level, tier: resolveTier(level, hasEngine, CURSOR_ENABLED, health) }));
      const skipped = [...new Map(tiers.flatMap(({ tier }) => tier.skipped ?? []).map((entry) => [entry.engine, entry])).values()];
      const runs = tiers.map(({ level, tier }) =>
        runFanOutWorker(prompt, cwd, level, tier),
      );

      if (mode === "race") {
        const { res, level, tier } = await raceFirstSuccess(runs);
        return format(
          "fan_out",
          res,
          { requestedLevel: level, matchedRequest: isDefaultTierEngine(level, tier.engine) },
          { engine: res.engine ?? tier.engine, model: tier.model, effort: tier.effort },
          skipped,
          true,
        );
      }

      const settled = await Promise.allSettled(runs);
      const outputs: FanOutWorkerOutput[] = settled.map((s, i) =>
        s.status === "fulfilled"
          ? { engine: s.value.tier.engine, level: s.value.level, sessionId: s.value.res.sessionId, text: s.value.res.text }
          : { engine: tiers[i].tier.engine, level: tiers[i].level, text: String(s.reason), error: true },
      );
      const footer = outputs
        .map((o) => `- ${o.engine} (level ${o.level})${o.sessionId ? `: ${formatSessionHandle(o.engine as Engine, o.sessionId)}` : o.error ? ": FAILED" : ": no session_id"}`)
        .join("\n");
      const successful = settled.flatMap((entry) => entry.status === "fulfilled" ? [entry.value] : []);
      const gateStarted = Date.now();
      return runFanOutConsensusGate(
        successful.map((worker) => worker.res.text),
        JEV_FANOUT_ENABLED,
        JEV_FANOUT_THRESHOLD,
        (verdict) => {
          const first = successful[0];
          return format(
            "fan_out",
            { ...first.res, text: fanOutAgreementText(first.res.text, footer, verdict.probability) },
            undefined,
            {
              engine: first.res.engine ?? first.tier.engine,
              model: first.tier.model,
              effort: first.tier.effort,
              outcome: "success",
              durationMs: Date.now() - gateStarted,
            },
            skipped,
            true,
          );
        },
        async () => {
          const arbiterStarted = Date.now();
          const arbiterTier = resolveReadTool("explore", {}, process.env, hasEngine, CURSOR_ENABLED, health);
          const arbiterSkipped = [...new Map([...skipped, ...(arbiterTier.skipped ?? [])].map((entry) => [entry.engine, entry])).values()];
          let arbiter: CliResult;
          try {
            arbiter = await runCursor({
              prompt: fanOutArbiterPrompt(outputs),
              cwd,
              engine: arbiterTier.engine,
              model: arbiterTier.model,
              effort: arbiterTier.effort,
              health,
              mode: "ask",
              agentPrompt: withTerseStyle(),
              tool: "fan_out",
            });
          } catch (err) {
            logUsage("fan_out", 0, undefined, failedRun(err, arbiterTier.engine, Date.now() - arbiterStarted, arbiterTier));
            throw err;
          }
          return format(
            "fan_out",
            { ...arbiter, text: `${arbiter.text}\n\nWorker sessions (pass to follow_up):\n${footer}` },
            undefined,
            {
              engine: arbiter.engine ?? arbiterTier.engine,
              model: arbiterTier.model,
              outcome: "success",
              durationMs: Date.now() - arbiterStarted,
            },
            arbiterSkipped,
          );
        },
        { ask: askInternalJev, log: logDecision },
      );
    },
  );

  server.registerTool(
    "generate_image",
    {
      description:
        "Generate or edit bitmap images via the keyless codex or grok CLI image tools. Returns ONLY the saved file path (never image bytes) to preserve context. out_path must be inside cwd (the sandbox only mounts cwd).",
      inputSchema: inputObject({
        description: z.string().describe("What image to generate, or — when input_images is set — how to edit them. Free-form natural language."),
        out_path: z.string().describe("Where to save the resulting PNG, relative to cwd (the sandbox only mounts cwd, so paths outside it fail)."),
        input_images: z
          .array(z.string())
          .optional()
          .describe("Optional source image file paths to EDIT (relative to cwd). Omit to generate a fresh image."),
        engine: z
          .enum(["codex", "grok"])
          .optional()
          .describe("Image engine: 'codex' (gpt-image-2, default) or 'grok' (grok-4.5-build via Grok subscription). Both keyless."),
        cwd: z.string().optional().describe("Absolute path to the project root. Defaults to the server's cwd."),
      }),
    },
    async ({ description, out_path, input_images, engine, cwd }) => {
      const eng = engine ?? "codex";
      if (!hasEngine(eng)) {
        return {
          content: [{
            type: "text" as const,
            text: eng === "grok"
              ? "generate_image requires the grok CLI — install it and run `grok login`."
              : "generate_image requires the codex CLI (for image_gen / gpt-image-2). Install codex and log in.",
          }],
        };
      }
      const prompt = eng === "grok"
        ? generateImageGrokPrompt(description, out_path, input_images)
        : generateImagePrompt(description, out_path, input_images);
      if (eng === "grok") {
        return formatRun(
          "generate_image",
          "grok",
          () => runCursor({ prompt, cwd, engine: "grok", force: true, tool: "generate_image" }),
          undefined,
        );
      }
      return formatRun(
        "generate_image",
        "codex",
        () => runCursor({
          prompt,
          cwd,
          engine: "codex",
          model: IMAGE_MODEL,
          effort: "low",
          force: true,
          images: input_images,
          tool: "generate_image",
        }),
        undefined,
        { model: IMAGE_MODEL, effort: "low" },
      );
    },
  );

  server.registerTool(
    "follow_up",
    {
      description:
        "Continue a previous Cursor session by session_id (returned by every other tool). The prior context lives on Cursor's side, so you don't resend it. When continuing a read-only session (explore/read_slice/web_lookup), pass mode:'ask' to keep it read-only — otherwise the resumed run regains full tool access.",
      inputSchema: inputObject({
        session_id: z.string().describe("The session id returned by a previous polyagent-mcp call."),
        question: z.string().describe("The follow-up question."),
        mode: z
          .enum(["plan", "ask"])
          .optional()
          .describe("Read-only mode to keep on the resumed session. Use 'ask' when continuing an explore/read_slice/web_lookup. Omit to continue a delegate with full tool access."),
        ...routing,
      }),
    },
    // force: mesma razão do delegate — ao continuar uma sessão que roda shell (delegate/run_filtered),
    // o sandbox rejeita todo comando sem --force. mode:'ask' (quando passado) mantém o filesystem read-only.
    async ({ session_id, question, mode, cwd, model, effort }) => {
      const { engine, id } = parseSessionHandle(session_id);
      return format(
        "follow_up",
        await runCursor({ prompt: question, engine, resume: id, mode, cwd, model, effort, force: true, agentPrompt: withTerseStyle(), tool: "follow_up" }),
      );
    },
  );

  server.registerTool(
    "bridge_stats",
    {
      description:
        "Report this bridge's usage: calls and chars returned to context per tool (the real cost), engine health with cause and local eligibility time, plus local rating benchmarks. Use reset_health with engine names to clear their health history. Requires POLYAGENT_LOG to persist resets and usage.",
      inputSchema: inputObject({
        export: z.boolean().optional().describe("Also export the ratings markdown to research/bench/<YYYY-MM-DD>-ratings.md."),
        reset_health: z.array(z.string()).optional().describe("Reset health for these engines: cursor, grok, codex, claude, opencode, kimi, muse. Persists reset events in POLYAGENT_LOG."),
      }),
    },
    async ({ export: exportRequested, reset_health }) => {
      if (reset_health?.length) logHealthResets(buildHealthResetEntries(reset_health, Date.now()));
      const entries = readUsage();
      const stats = aggregate(entries);
      const ratings = ratingStats(entries);
      const ratingGroups = Object.keys(ratings);
      const tools = Object.keys(stats);
      const sections: string[] = [];
      const health = engineHealthReport(entries, Date.now(), 30 * 60 * 1000, DEFAULT_TIMEOUT_MS, QUOTA_WINDOW_MS);
      if (Object.keys(health).length) sections.push(renderEngineHealth(health));
      if (entries.length || USAGE_LOG) sections.push(renderDelegationReport(delegationReport(entries, Date.now())));
      const workerTable = renderWorkerUsage(aggregateWorkerUsage(entries));
      if (workerTable) sections.push(workerTable);
      if (tools.length) {
        const lines = tools
          .sort((a, b) => stats[b].totalOutChars - stats[a].totalOutChars)
          .map((t) => `${t}: ${stats[t].calls} calls, ${stats[t].totalOutChars} chars returned (avg ${stats[t].avgOutChars})`);
        sections.push(lines.join("\n"));
      }
      if (ratingGroups.length) {
        const table = renderRatingStats(ratings);
        const ratingCount = Object.values(ratings).reduce((sum, stat) => sum + stat.ratings, 0);
        sections.push(`Ratings (${ratingCount})\n${table}`);
        if (exportRequested) {
          const date = new Date().toISOString().slice(0, 10);
          const exportPath = join(REPO_ROOT, "research", "bench", `${date}-ratings.md`);
          try {
            mkdirSync(dirname(exportPath), { recursive: true });
            writeFileSync(exportPath, `# Bridge ratings — ${date} (${ratingCount} ratings)\n\n${table}\n`, "utf8");
            sections.push(`Ratings exported to ${exportPath}`);
          } catch {
            sections.push(`Could not export ratings to ${exportPath}.`);
          }
        }
      }
      if (!sections.length) {
        return {
          content: [
            { type: "text" as const, text: "No usage logged. Set POLYAGENT_LOG=/path/to/log.jsonl to enable logging." },
          ],
        };
      }
      return { content: [{ type: "text" as const, text: sections.join("\n\n") }] };
    },
  );

  server.registerTool(
    "rate",
    {
      _meta: alwaysLoadMeta(PROFILE, "rate"),
      description:
        "Rate after you reviewed the result; ratings stay local in POLYAGENT_LOG and feed bridge_stats. Anchored scale: 5 = correct and complete, no fixes needed; 4 = correct, small gaps; 3 = usable after fixes; 2 = mostly wrong or incomplete; 1 = wrong, harmful, or hollow evidence (claimed checks that proved nothing).",
      inputSchema: inputObject({
        session_id: z.string().describe("The session_id footer handle to grade, such as codex:abc."),
        score: z.number().int().min(1).max(5).describe("Integer score from 1 to 5 using the anchored scale in this tool description."),
        note: z.string().optional().describe("Optional private note; secrets are scrubbed and the note is capped at 300 characters."),
      }),
    },
    async ({ session_id, score, note }) => {
      if (!USAGE_LOG) {
        return { content: [{ type: "text" as const, text: "Ratings need POLYAGENT_LOG to be set; no rating was stored." }] };
      }
      const scrubbedNote = scrubSecrets(note ?? "").text;
      const stored = logRating(session_id, score, scrubbedNote);
      if (!stored) {
        return { content: [{ type: "text" as const, text: "Rating was not stored. Check that POLYAGENT_LOG is writable." }] };
      }
      const found = readUsage().some((entry) => entry.tool !== "rate" && entry.sessionId === session_id);
      const text = found
        ? `Rating stored for ${session_id}.`
        : `Rating stored for ${session_id}; session was not found in POLYAGENT_LOG and will remain unrouted.`;
      return { content: [{ type: "text" as const, text }] };
    },
  );

  server.registerTool(
    "decide",
    {
      description:
        "Ask a System One decision model (default Baseten Elephant 1, free; Jev via model override) for a structured decision: calibrated probabilities for noul questions or a typed label with probabilities for choice questions, not free-form text. Useful for gating risky tool calls, classification, or verifying a worker's claim. ~0.5s through OpenRouter; the free default allows 20 req/min and a daily cap, with a 16K context.",
      inputSchema: inputObject({
        state: z
          .union([z.string(), z.record(z.string(), z.unknown())])
          .describe("Current decision state as text or a JSON object."),
        questions: z
          .record(z.string(), inputObject({
            type: z.enum(["noul", "choice"]),
            instructions: z.string(),
            criteria: z.record(z.string(), z.string()).optional(),
          }))
          .describe("Named questions. A choice question must include at least one criteria label and description."),
        model: z.string().optional().describe(`Jev model override. Defaults to ${JEV_MODEL}.`),
      }),
    },
    async ({ state, questions, model }) => {
      const started = Date.now();
      try {
        const result = await askInternalJev({ state, questions, model });
        const latencyMs = Date.now() - started;
        const text = JSON.stringify({
          answers: result.answers,
          model: result.model ?? model ?? JEV_MODEL,
          usage: { cost: result.usage?.cost ?? null },
          latency_ms: latencyMs,
        });
        logUsage("decide", text.length, undefined, {
          engine: "jev",
          outcome: "success",
          durationMs: latencyMs,
        });
        return { content: [{ type: "text" as const, text }] };
      } catch (error) {
        logUsage("decide", 0, undefined, {
          engine: "jev",
          outcome: "failure",
          durationMs: Date.now() - started,
        });
        throw error;
      }
    },
  );

  skillCatalog.attach(server);
  return server;
}

// Falha cedo se o sandbox obrigatório não puder ser montado — melhor não subir do que subir degradado.
sandboxPreflight();

// Só atualiza um bloco que `npm run install-claude-md` já instalou; nunca escreve no stdout (canal MCP).
if (CLAUDE_MD_BOOT_SYNC) {
  try {
    syncClaudeMd(CLAUDE_MD_PATH, "boot", renderPolyagentBlock(PACKAGE_VERSION), nodeClaudeMdFs);
  } catch {
    // Erro de disco no CLAUDE.md não pode impedir o server de subir.
  }
}

// Mesma regra para a skill: só reescreve o que `npm run install-skill` instalou (com marcador).
if (SKILL_BOOT_SYNC) {
  const skill = renderPolyagentSkill(PACKAGE_VERSION);
  for (const root of SKILL_ROOTS) {
    try {
      syncSkill(root, "boot", skill, nodeSkillFs);
    } catch {
      // Raiz sem permissão de escrita não pode impedir o server de subir.
    }
  }
}

// Issue #119: a mesma skill sai pela extensão de Skills do MCP, então o host que a suporta a recebe
// sem `install-skill` (medido 2026-11-30: o Claude Code 2.1.330 do Desktop listou e carregou). Só nome e descrição entram no contexto;
// o corpo carrega quando a skill é usada.
const skillCatalog = await SkillCatalog.load(
  memorySkillFiles({ [`${SKILL_NAME}/SKILL.md`]: renderPolyagentSkill(PACKAGE_VERSION) }),
  { strict: true },
);

// Sem `onerror` o serveStdio descarta em silêncio a falha da fábrica ou do connect; o stderr não é o
// canal MCP, então registrar ali é seguro.
serveStdio(createPolyagentServer, {
  onerror: (error) => process.stderr.write(`polyagent-mcp: ${error.stack ?? error.message}\n`),
});
