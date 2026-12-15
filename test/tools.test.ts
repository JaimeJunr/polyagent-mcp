import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { AA_LINE } from "../src/claudeMd.js";

const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const indexSrc = readFileSync(path.join(repoRoot, "src", "server.ts"), "utf8");
// O boot (preflight, syncs, stdio) ficou em index.ts quando o registro foi para server.ts (issue #118).
const bootSrc = readFileSync(path.join(repoRoot, "src", "index.ts"), "utf8");
// O README ficou curto; tabela de tools e escada AA moram em docs/.
const readme = ["docs/tools.md", "docs/steering.md"]
  .map((f) => readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

describe("tool surface (US-003)", () => {
  it("registra exatamente onze tools", () => {
    const calls = indexSrc.match(/server\.registerTool\(/g) ?? [];
    expect(calls).toHaveLength(11);
  });

  it("não registra mais as tools plan e build", () => {
    expect(indexSrc).not.toMatch(/registerTool\(\s*"plan"/);
    expect(indexSrc).not.toMatch(/registerTool\(\s*"build"/);
    expect(indexSrc).not.toMatch(/\bplanPrompt\b/);
    expect(indexSrc).not.toMatch(/\bbuildPrompt\b/);
  });

  it("as instructions do server não anunciam mais o two-phase plan → build", () => {
    expect(indexSrc).not.toMatch(/Two-phase work/);
    // o resto do roteamento continua intacto
    expect(indexSrc).toMatch(/self-contained implementation, commits, PRs/);
    expect(indexSrc).toMatch(/Worker tools return a session_id for follow_up\. decide returns structured JSON\. Results can be graded with rate\./);
  });

  it("as instructions do server roteiam comparação e veredito arriscado para fan_out", () => {
    expect(indexSrc).toMatch(/compare 2\+ approaches, or cross-check a risky verdict with fan_out \(mode consensus\)/);
  });

  it("as instructions separam o polyagent de um MCP server chamado codex", () => {
    expect(indexSrc).toMatch(/MCP server named \\"codex\\"/);
    expect(indexSrc).toMatch(/says nothing about polyagent/);
  });

  it("as instructions mandam delegar o resto quando a tarefa precisa de skills, subagents ou browser", () => {
    expect(indexSrc).toContain("Workers have no MCP servers or browser.");
    expect(indexSrc).toContain("Delegate the rest.");
    expect(indexSrc).toMatch(/a skill with agent: \{ skill: 'plugin:name' \}/);
    expect(indexSrc).toMatch(/mounted read-only/);
    expect(indexSrc).toMatch(/only steps that need an MCP server or a browser stay with you/i);
    expect(indexSrc).not.toMatch(/paste what the worker needs/);
    expect(indexSrc).toMatch(/agent:.{0,3}<name>/);
  });

  it("as instructions referenciam delegate.level e preservam o alerta de custo", () => {
    expect(indexSrc).toContain("See delegate.level. Low/middle cover most work. High is expensive.");
  });

  it("as instructions preservam a fronteira de roteamento e a exceção para tarefas pequenas", () => {
    expect(indexSrc).toContain("over native Read, Grep, WebSearch, or Bash for pure reading, locating, web lookup, and grunt work");
    expect(indexSrc).toContain("Use native Read only when you are about to edit that file");
    expect(indexSrc).toContain("For a tiny or one-line fix, do it yourself");
    expect(indexSrc).toContain("Reserve native subagents for specialized host tools.");
  });

  it("a descrição do param agent mostra os formatos aceitos e indica que a pasta da skill é RO", () => {
    const delegate = registeredToolBlock("delegate");
    expect(delegate).toContain("Pass an agent name, inline { prompt }, or { skill: 'plugin:name' } with a read-only skill folder.");
  });

  it("sincroniza o bloco do CLAUDE.md no boot, antes de servir, sem quebrar o startup", () => {
    const sync = bootSrc.indexOf('syncClaudeMd(CLAUDE_MD_PATH, "boot"');
    expect(sync).toBeGreaterThan(-1);
    expect(bootSrc.slice(sync - 200, sync)).toMatch(/if \(CLAUDE_MD_BOOT_SYNC\)/);
    const serve = bootSrc.indexOf("serveStdio(() => createPolyagentServer(skillCatalog), {");
    expect(serve).toBeGreaterThan(-1);
    expect(sync).toBeLessThan(serve);
    // Sem onerror o serveStdio descarta a falha da fábrica em silêncio.
    expect(bootSrc.slice(serve, serve + 200)).toContain("onerror:");
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    expect(pkg.scripts["install-claude-md"]).toBe("node dist/installClaudeMd.js");
  });

  it("prompts.ts não exporta mais planPrompt/buildPrompt, mas mantém ExploreMode", async () => {
    const mod = await import("../src/prompts.js");
    expect("planPrompt" in mod).toBe(false);
    expect("buildPrompt" in mod).toBe(false);
    const promptsSrc = readFileSync(path.join(repoRoot, "src", "prompts.ts"), "utf8");
    expect(promptsSrc).toMatch(/export type ExploreMode = "plan" \| "ask";/);
  });

  function registeredToolBlock(name: string): string {
    const start = indexSrc.search(new RegExp(`registerTool\\(\\s+"${name}"`));
    expect(start, name).toBeGreaterThan(-1);
    const from = start + "registerTool(".length;
    const next = indexSrc.indexOf("registerTool(", from);
    return next === -1 ? indexSrc.slice(start) : indexSrc.slice(start, next);
  }

  it("execution tools append evidenceNote; read tools do not", () => {
    for (const tool of ["delegate"]) {
      const block = registeredToolBlock(tool);
      expect(block).toMatch(/budgetNote\(/);
      expect(block).toMatch(/evidenceNote\(\)/);
    }
    for (const tool of ["explore", "read_slice", "run_filtered", "web_lookup"]) {
      expect(registeredToolBlock(tool)).not.toMatch(/evidenceNote\(\)/);
      expect(registeredToolBlock(tool)).not.toMatch(/budgetNote\(/);
    }
  });

  it("wires the optional Jev gate after fan_out workers settle and the shadow around delegate work", () => {
    const fanOut = registeredToolBlock("fan_out");
    expect(fanOut.indexOf("const settled = await Promise.allSettled(runs);")).toBeLessThan(
      fanOut.indexOf("runFanOutConsensusGate("),
    );
    expect(fanOut).toContain("JEV_FANOUT_ENABLED");
    expect(fanOut).toContain("fanOutAgreementText(first.res.text, footer");
    const delegate = registeredToolBlock("delegate");
    expect(delegate).toContain("JEV_SHADOW_ENABLED");
    expect(delegate).toContain("const verified = verifyingWorker(work, prompt);");
    expect(delegate).toContain("withDelegateShadow(verified, prompt, level");
  });

  it("delegate anexa o aviso de tarefa minúscula controlado por POLYAGENT_TINY_GUARD", () => {
    const delegate = registeredToolBlock("delegate");
    expect(delegate).toContain("appendTinyTaskHint(");
    expect(delegate).toContain("TINY_GUARD_ENABLED");
  });

  it("bridge_stats inclui o relatório de delegação calculado do log", () => {
    const stats = registeredToolBlock("bridge_stats");
    expect(stats).toContain("if (entries.length || USAGE_LOG) sections.push(renderDelegationReport(delegationReport(entries, Date.now())));");
  });

  it("alwaysLoad inclui delegate, explore, run_filtered, web_lookup, fan_out e rate", () => {
    // fast_delegate removido e read_slice rebaixada (deferred) em 2026-11-16.
    const alwaysLoad = [
      "delegate", "explore", "run_filtered", "web_lookup",
      "fan_out", "rate",
    ];
    for (const tool of alwaysLoad) {
      expect(registeredToolBlock(tool)).toContain(`_meta: alwaysLoadMeta(profile, "${tool}")`);
    }
    for (const tool of ["read_slice", "generate_image", "follow_up", "bridge_stats", "decide"]) {
      expect(registeredToolBlock(tool)).not.toContain("alwaysLoadMeta(");
      expect(registeredToolBlock(tool)).not.toMatch(/"anthropic\/alwaysLoad"/);
    }
  });

  it("README lista as onze tools reais, sem linhas de plan/build", () => {
    for (const tool of [
      "delegate", "explore", "read_slice", "run_filtered",
      "web_lookup", "fan_out", "generate_image", "follow_up", "bridge_stats", "decide",
      "rate",
    ]) {
      expect(readme).toMatch(new RegExp(`^\\| \`${tool}\` \\|`, "m"));
    }
    expect(readme).not.toMatch(/^\| `plan` \|/m);
    expect(readme).not.toMatch(/^\| `build` \|/m);
    expect(readme).not.toMatch(/plan\(task\) then build\(plan\)/);
  });

  it("README descreve a escada AA atual", () => {
    expect(readme.replace(/\s+/g, " ")).toContain(AA_LINE);
    expect(readme).toContain("middle=GPT-6.2 Sol medium (codex)");
    expect(readme.match(/high=GPT-6\.3 Astra high \(codex\)/g)).toHaveLength(2);
  });

  // As superfícies que publicam a escada mantêm a mesma evidência.
  it.each([
    "src/claudeMd.ts", "hooks/prefer-polyagent.mjs",
    "docs/steering.md", "CLAUDE.md",
  ])("%s preserves the shared AA coding index statement", (file) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    expect(text).toContain("AA coding index (Codex): Luna max 26 / US$0.19, Sol 6.2 medium 45 / US$0.57, Astra 6.3 high 54 / US$2.15");
    expect(text).not.toContain("$0.07 → $0.21 (~3×) → $1.82 (~8.7×)");
  });

  it("footer orienta a continuar e avaliar a sessão", () => {
    expect(indexSrc).toContain("session_id: ${sessionHandle} (pass to follow_up to continue; grade it with rate(session_id, score 1-5))");
  });
});

describe("deny (delegate)", () => {
  function registeredToolBlock(name: string): string {
    const start = indexSrc.search(new RegExp(`registerTool\\(\\s+"${name}"`));
    expect(start, name).toBeGreaterThan(-1);
    const next = indexSrc.indexOf("registerTool(", start + "registerTool(".length);
    return next === -1 ? indexSrc.slice(start) : indexSrc.slice(start, next);
  }

  it.each(["delegate"])("%s expõe deny no próprio inputSchema e repassa ao worker", (tool) => {
    const block = registeredToolBlock(tool);
    expect(block).toMatch(/deny: denySchema\.optional\(\)/);
    expect(block).toMatch(/async \(\{[^)]*\bdeny\b[^)]*\}\)/);
    expect(block).toContain("deny,");
    expect(block).toContain("denyNote(deny)");
    expect(block).toContain("not a security boundary");
  });

  it("deny não vai no objeto routing compartilhado", () => {
    const routing = indexSrc.slice(indexSrc.indexOf("const routing = {"), indexSrc.indexOf("};", indexSrc.indexOf("const routing = {")));
    expect(routing).not.toMatch(/\bdeny\b/);
  });

  it("README documenta deny em delegate", () => {
    for (const tool of ["delegate"]) {
      const row = readme.split("\n").find((line) => line.startsWith(`| \`${tool}\` |`)) ?? "";
      expect(row).toContain("`deny`");
    }
  });
});

it("delegate.engine indica o efeito do override sobre modelo e esforço", () => {
  expect(indexSrc).toContain("Override the level's engine (codex|grok|claude|cursor|opencode|kimi|muse); a different engine uses its own model and effort defaults.");
});
