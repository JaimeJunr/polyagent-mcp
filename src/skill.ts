import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { LEVELS } from "./cli.js";
import { AA_LINE, tierEntry } from "./claudeMd.js";

// Skill gerenciada, no mesmo molde do ai-memory: o bloco do CLAUDE.md fica sempre carregado e
// curto; a skill só entra quando a descrição casa com a tarefa, então carrega o "como usar bem"
// (prompt de worker, engine, deny, agent, follow_up, nota) que não cabe no contexto fixo. Gerada de TIERS para
// os níveis nunca divergirem do código.
export const SKILL_NAME = "polyagent";
export const SKILL_MARKER_PREFIX = "<!-- polyagent-mcp-managed: routing-skill";

// Claude Code lê ~/.claude/skills; Codex, OpenCode e demais clientes AGENTS-aware leem ~/.agents/skills.
export const SKILL_ROOTS: string[] = process.env.POLYAGENT_SKILL_ROOTS
  ? process.env.POLYAGENT_SKILL_ROOTS.split(":").filter(Boolean)
  : [join(homedir(), ".claude", "skills"), join(homedir(), ".agents", "skills")];
export const SKILL_BOOT_SYNC = !/^(off|0|false|no)$/i.test(process.env.POLYAGENT_SKILL ?? "");

export type SkillSyncMode = "boot" | "install" | "dry-run";
export type SkillSyncAction = "created" | "replaced" | "unchanged" | "skipped";

export interface SkillSyncResult {
  path: string;
  action: SkillSyncAction;
  reason?: string;
}

export interface SkillFs {
  read(path: string): string | undefined;
  write(path: string, text: string): void;
}

export const nodeSkillFs: SkillFs = {
  read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
};

export function skillPath(root: string): string {
  return join(root, SKILL_NAME, "SKILL.md");
}

function tierLines(): string {
  return LEVELS.map((level) => `- \`${tierEntry(level)}\``).join("\n");
}

export function renderPolyagentSkill(version: string): string {
  return `---
name: ${SKILL_NAME}
description: "Use whenever you are about to read, search or map code, run a command with noisy output, look something up on the web, hand off implementation (feature, bugfix, multi-file edit, build fix, commit, PR), compare two or more approaches, or get a costly verdict (review, root cause, migration) — even when polyagent is not named. Covers which polyagent tool fits, how to write a worker prompt that stands alone, picking a level, deny guardrails, handing over subagents and skills, follow_up and rating."
---
${SKILL_MARKER_PREFIX} v=${version} -->
<!-- Managed by polyagent-mcp: rewritten when the server starts. Remove this marker line to keep your own edits. -->

# polyagent

You are the orchestrator. polyagent runs the work on cheap headless CLIs (codex, claude, opencode) inside a
sandbox, and only the worker's conclusion enters your context. Your job is to route, brief and verify.

## Pick the tool

| You want to | Call |
| --- | --- |
| Map the repo, find where X lives, list call sites | \`explore(question)\` |
| A specific function or section of a known file | \`read_slice(files, want)\` |
| Run a build, test or log command and keep only the signal | \`run_filtered(command, want)\` |
| Docs, API reference, error message, current version | \`web_lookup(query)\` |
| Self-contained execution: code, edits, commits, PRs, fix a build | \`delegate(prompt, level)\` |
| Choose between 2+ options, or a verdict costly to get wrong | \`fan_out(prompt, levels, mode: "consensus")\` |
| First acceptable answer across engines | \`fan_out(prompt, levels, mode: "race")\` |

Native Read stays for the file you are about to Edit. Steps that need an MCP server or a browser stay with you;
everything else in the same task can still be delegated.

**Self-contained task: delegate first, explore second.** When the whole task is something a worker can
finish alone and is medium-sized or larger (several functions plus tests, a batch, a feature), call \`delegate\`
with the full task before using \`explore\`/\`read_slice\`/native Read yourself. Measured pilots
(\`research/2026-11-15-piloto-controlado.md\`, \`research/2026-11-15-limiar-tamanho.md\`) found delegating upfront
cut the host's API-cost proxy by 25-48% there, while a one-line or tiny fix cost more when delegated: do those
yourself. Just having polyagent available, with no upfront delegation, did not save anything by itself. Explore
first only when you must decide something (which file, which approach) before a worker could run alone.

## Write a worker prompt that stands alone

The worker sees nothing of this conversation. Every prompt says:

1. **Where:** the repo (\`cwd\`) and the files or area to touch.
2. **What:** one task, with the facts you already found (paths, error text, decisions). Never "as discussed".
3. **Done:** how to verify it, e.g. the exact test command, and what to report back.
4. **Limits:** what not to touch, and whether to commit.

Ask for the evidence denominator ("how many files did the check scan"), not just "it passed": an empty scan
also passes.

## Pick the level

${tierLines()}

Pass the name as a quoted JSON string: \`{"level": "<name>"}\` with \`"low"\`, \`"middle"\` or \`"high"\`. A bare name
without quotes is invalid JSON and the host
rejects the call before it reaches polyagent.

${AA_LINE}. Start at the lowest level that can do it; low and
middle cover most implementation. Go to high only after a cheaper level failed, or for a frontier verdict
(hard debugging, cross-file impact, merge/no-merge). High runs on codex; its reserve shares the Claude Code subscription with you.

For \`fan_out\`, start with \`levels: ["low", "middle"]\`; add \`"high"\` only when they disagree or the verdict is costly.

## Override the engine

- \`delegate\`, \`explore\` and \`run_filtered\` accept \`codex\`, \`grok\`, \`claude\`, \`opencode\`, \`kimi\`, \`muse\`
  and \`cursor\` (Cursor requires \`POLYAGENT_ENABLE_CURSOR=1\`). \`web_lookup\` needs web search, so it only
  accepts \`codex\` or \`claude\`. Read-only tools need the sandbox with any non-Codex engine.
- In \`delegate\`, \`engine\` overrides the level's primary engine. If they differ, the tier model and effort
  are not inherited. Pass compatible \`model\` and \`effort\` overrides or use the selected CLI's defaults.
  OpenCode defaults to \`openrouter/inception/mercury-2\` (set \`POLYAGENT_OPENCODE_MODEL\` to change it).
  Explicit OpenCode models must use \`provider/model\` format, e.g. \`google/gemini-3.8-flash\`.
- The call's \`engine\` beats \`POLYAGENT_EXPLORE_ENGINE\`, \`POLYAGENT_RUN_FILTERED_ENGINE\` or
  \`POLYAGENT_WEB_LOOKUP_ENGINE\` for the corresponding tool. With neither override, the fast cascade
  skips missing or unhealthy engines, including those out of quota: Codex GPT-6 Luna medium, Claude
  Haiku 5.5 medium (both subscriptions), then OpenRouter mercury-2 (pay per token), Grok 4.5 low and
  opt-in Cursor. On Codex, \`explore\` and \`web_lookup\` use \`POLYAGENT_EXPLORE_MODEL\` and
  \`POLYAGENT_EXPLORE_EFFORT\` as defaults. The web cascade stops at Claude.

## Guardrails

- \`deny\` on \`delegate\` blocks commands inside the sandbox (exit 126):
  \`deny: ["git push", "git merge", "rm", "make db-up", "npx prisma migrate", "python manage.py migrate", "docker compose down"]\`.
  Rules name a command and the args that identify it. For Git, match the subcommand after global options.
  For other commands, args must occur as an ordered subsequence of exact tokens, so \`make -j4 db-up\`
  and \`docker compose -f x.yml down\` match but \`db-up2\` does not. Only commands on PATH are caught,
  so scripts run by path (\`bin/rails\`, \`./manage.py\`) and indirect runs (\`npm run migrate\`) bypass
  the shim. The worker is told up front. This is a guardrail against accidents, not a security boundary:
  the worker can reach the binary another way. Requires bwrap and is refused when \`POLYAGENT_SANDBOX=off\`.
- \`explore\`, \`read_slice\` and \`web_lookup\` are read-only. \`delegate\` and \`run_filtered\`
  have full access.

## Hand over subagents and skills

Workers do not load your subagents or skills on their own. Pass them through \`agent\`:

- Subagent: \`agent: "<name>"\`, e.g. \`pit:issue-investigator\` or \`code-reviewer\`. Names resolve
  from the worker project's, host project's or home \`.claude/agents\` and from \`~/.claude/plugins\`.
- Skill: \`agent: { skill: "plugin:name" }\`, e.g. \`{ skill: "ivt-quality:security-audit" }\`.
  Its SKILL.md becomes the persona, and its folder (including \`scripts/\` and \`references/\`) is mounted
  read-only in the worker sandbox.
- Inline persona: \`agent: { prompt: "..." }\` skips file lookup.

Personas work at every level and with every engine. Claude uses \`--append-system-prompt\`, Grok uses
\`--rules\`, Codex uses \`developer_instructions\`, and Cursor, OpenCode, Kimi and Muse prefix the prompt.

## After the result

- Verify before you report it done: check the diff, rerun the test, read the slice. A worker's "done" is a claim.
- Continue the same worker with \`follow_up(session_id, prompt)\` instead of resending context. When continuing
  \`explore\`/\`read_slice\`/\`web_lookup\`, pass \`mode: "ask"\` or the resumed run regains full access.
- Grade it with \`rate(session_id, score)\`: 5 correct and complete; 4 small gaps; 3 usable after fixes;
  2 mostly wrong; 1 wrong, harmful or hollow evidence. Rate the read tools too.

## When something fails

- An MCP server named \`codex\` failing says nothing about polyagent: it spawns the CLIs itself. Call the tool.
- A quota error names the engine or level that still has quota; use it. Rate limits mean wait, not switch.
- A timeout is a safety net (30 min by default): split the task instead of retrying it whole.
`;
}

/**
 * Sincroniza a skill numa raiz. Só sobrescreve arquivo com o marcador de posse, para nunca apagar
 * uma skill homônima escrita pelo usuário. `boot` só atualiza o que já foi instalado e nunca cria.
 */
export function syncSkill(root: string, mode: SkillSyncMode, text: string, fs: SkillFs): SkillSyncResult {
  const path = skillPath(root);
  const original = fs.read(path);
  if (original !== undefined && !original.includes(SKILL_MARKER_PREFIX)) {
    return { path, action: "skipped", reason: `same-name skill without the ${SKILL_MARKER_PREFIX} marker is user-owned` };
  }
  if (original === undefined && mode === "boot") return { path, action: "skipped", reason: "not installed" };
  if (original === text) return { path, action: "unchanged" };
  const action: SkillSyncAction = original === undefined ? "created" : "replaced";
  if (mode !== "dry-run") fs.write(path, text);
  return { path, action };
}
