import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  resolveAuxTool, resolveRunFiltered, ENGINE_CAPABILITIES, AUX_TOOL_REQUIREMENTS, AUX_TOOL_ENV,
  type Engine,
} from "../src/cli.js";

const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const indexSrc = readFileSync(path.join(repoRoot, "src", "server.ts"), "utf8");

const AUX = ["explore", "read_slice", "run_filtered", "web_lookup"] as const;
const NON_CODEX_ENGINES = (Object.keys(ENGINE_CAPABILITIES) as Engine[])
  .filter((engine) => engine !== "codex");

describe("matriz de capacidade por engine (US-004)", () => {
  it("declara web search só no codex e no claude (WebSearch nativo do claude -p)", () => {
    expect(ENGINE_CAPABILITIES.codex.webSearch).toBe(true);
    expect(ENGINE_CAPABILITIES.claude.webSearch).toBe(true);
    for (const engine of NON_CODEX_ENGINES.filter((e) => e !== "claude")) {
      expect(ENGINE_CAPABILITIES[engine].webSearch).toBe(false);
    }
  });

  it("declara read-only de engine só no codex, e read-only de sandbox em todos", () => {
    expect(ENGINE_CAPABILITIES.codex.engineReadOnly).toBe(true);
    expect(NON_CODEX_ENGINES).toContain("muse");
    expect(ENGINE_CAPABILITIES.muse.engineReadOnly).toBe(false);
    for (const engine of NON_CODEX_ENGINES) {
      expect(ENGINE_CAPABILITIES[engine].engineReadOnly).toBe(false);
    }
    for (const engine of Object.keys(ENGINE_CAPABILITIES) as Engine[]) {
      expect(ENGINE_CAPABILITIES[engine].sandboxReadOnly).toBe(true);
    }
  });

  it("registra o que cada engine faz com mode no nível do CLI", () => {
    expect(ENGINE_CAPABILITIES.codex.modeAtEngineLevel).toMatch(/-s read-only/);
    expect(ENGINE_CAPABILITIES.grok.modeAtEngineLevel).toMatch(/--always-approve/);
    expect(ENGINE_CAPABILITIES.claude.modeAtEngineLevel).toMatch(/--dangerously-skip-permissions/);
  });

  it("exige read-only só nas três tools de leitura e web search só no web_lookup", () => {
    expect(AUX_TOOL_REQUIREMENTS.explore.readOnly).toBe(true);
    expect(AUX_TOOL_REQUIREMENTS.read_slice.readOnly).toBe(true);
    expect(AUX_TOOL_REQUIREMENTS.web_lookup.readOnly).toBe(true);
    expect(AUX_TOOL_REQUIREMENTS.run_filtered.readOnly).toBe(false);
    expect(AUX_TOOL_REQUIREMENTS.web_lookup.webSearch).toBe(true);
    expect(AUX_TOOL_REQUIREMENTS.explore.webSearch).toBe(false);
  });

  it("mapeia cada tool para o par de env POLYAGENT_<TOOL>_*", () => {
    expect(AUX_TOOL_ENV).toEqual({
      explore: "POLYAGENT_EXPLORE",
      read_slice: "POLYAGENT_READ_SLICE",
      run_filtered: "POLYAGENT_RUN_FILTERED",
      web_lookup: "POLYAGENT_WEB_LOOKUP",
    });
  });
});

describe("resolveAuxTool — precedência (US-004)", () => {
  it("sem override, as três de leitura mantêm codex + gpt-6-luna + medium explícito", () => {
    for (const tool of ["explore", "read_slice", "web_lookup"] as const) {
      expect(resolveAuxTool(tool, {}, {}, true)).toEqual({
        engine: "codex",
        model: "gpt-6-luna",
        effort: "medium",
      });
    }
  });

  it("usa o effort explícito do chamador no codex", () => {
    expect(resolveAuxTool("explore", { effort: "high" }, {}, true)).toEqual({
      engine: "codex",
      model: "gpt-6-luna",
      effort: "high",
    });
  });

  it("usa POLYAGENT_EXPLORE_EFFORT como override injetado", () => {
    expect(resolveAuxTool("read_slice", {}, { POLYAGENT_EXPLORE_EFFORT: "low" }, true).effort).toBe("low");
  });

  it("não injeta effort default em engine não-codex, mas preserva effort explícito", () => {
    expect(resolveAuxTool("explore", { engine: "claude" }, {}, true).effort).toBeUndefined();
    expect(resolveAuxTool("explore", { engine: "claude", effort: "low" }, {}, true).effort).toBe("low");
  });

  it("a env da tool sobrepõe o default", () => {
    const env = { POLYAGENT_READ_SLICE_ENGINE: "claude", POLYAGENT_READ_SLICE_MODEL: "claude-haiku-4-5" };
    expect(resolveAuxTool("read_slice", {}, env, true)).toEqual({
      engine: "claude",
      model: "claude-haiku-4-5",
    });
  });

  it("a env de uma tool não vaza para outra", () => {
    const env = { POLYAGENT_READ_SLICE_ENGINE: "claude" };
    expect(resolveAuxTool("explore", {}, env, true).engine).toBe("codex");
  });

  it("o parâmetro da chamada sobrepõe a env da tool", () => {
    const env = { POLYAGENT_EXPLORE_ENGINE: "claude", POLYAGENT_EXPLORE_MODEL: "claude-haiku-4-5" };
    expect(resolveAuxTool("explore", { engine: "grok", model: "grok-4.5" }, env, true)).toEqual({
      engine: "grok",
      model: "grok-4.5",
    });
  });

  it("POLYAGENT_EXPLORE_MODEL segue valendo como default de modelo do codex nas três de leitura", () => {
    const env = { POLYAGENT_EXPLORE_MODEL: "gpt-6-sol" };
    expect(resolveAuxTool("explore", {}, env, true).model).toBe("gpt-6-sol");
    expect(resolveAuxTool("read_slice", {}, env, true).model).toBe("gpt-6-sol");
    expect(resolveAuxTool("web_lookup", {}, env, true).model).toBe("gpt-6-sol");
  });

  it("engine não-codex sem modelo explícito usa o default do próprio CLI", () => {
    expect(resolveAuxTool("run_filtered", { engine: "grok" }, {}, true).model).toBeUndefined();
  });
});

describe("resolveAuxTool — recusas (US-004)", () => {
  it("recusa engine inválida nomeando as válidas", () => {
    expect(() => resolveAuxTool("explore", { engine: "gpt5" }, {}, true)).toThrow(/gpt5/);
    expect(() => resolveAuxTool("explore", { engine: "gpt5" }, {}, true)).toThrow(/codex/);
    expect(() => resolveAuxTool("explore", {}, { POLYAGENT_EXPLORE_ENGINE: "nope" }, true))
      .toThrow(/POLYAGENT_EXPLORE_ENGINE/);
  });

  it("recusa engine sem web search no web_lookup, mesmo com sandbox ligado", () => {
    expect(() => resolveAuxTool("web_lookup", { engine: "grok" }, {}, true)).toThrow(/web search/i);
    expect(() => resolveAuxTool("web_lookup", { engine: "grok" }, {}, true)).toThrow(/codex.*claude/);
    expect(resolveAuxTool("web_lookup", { engine: "claude" }, {}, true).engine).toBe("claude");
  });

  it("recusa engine não-codex nas tools read-only quando o sandbox está desligado", () => {
    for (const tool of ["explore", "read_slice", "web_lookup"] as const) {
      expect(() => resolveAuxTool(tool, { engine: "claude" }, {}, false)).toThrow(/read-only/);
    }
  });

  it("aceita engine não-codex nas tools read-only quando o sandbox está ligado", () => {
    expect(resolveAuxTool("explore", { engine: "claude" }, {}, true).engine).toBe("claude");
    expect(resolveAuxTool("read_slice", { engine: "grok" }, {}, true).engine).toBe("grok");
  });

  it("run_filtered aceita qualquer engine, inclusive com sandbox desligado", () => {
    for (const engine of Object.keys(ENGINE_CAPABILITIES) as Engine[]) {
      expect(resolveAuxTool("run_filtered", { engine }, {}, false).engine).toBe(engine);
    }
  });
});

describe("superfície das tools auxiliares (US-004)", () => {
  it("o objeto routing compartilhado não ganha engine", () => {
    const routing = indexSrc.match(/const routing = \{[\s\S]*?\n\};/)?.[0] ?? "";
    expect(routing).not.toMatch(/engine/);
  });

  it("as quatro auxiliares declaram engine no próprio inputSchema", () => {
    for (const tool of AUX) {
      const block = indexSrc.match(
        new RegExp(`^([ \\t]*)server\\.registerTool\\(\\s*"${tool}"[\\s\\S]*?\\n\\1  \\},\\n`, "m"),
      )?.[0] ?? "";
      expect(block, tool).toMatch(/engine: z\s*\n?\s*\.string\(\)|engine: z\.string\(\)/);
    }
  });

  it("as três de leitura e o árbitro resolvem por resolveReadTool; run_filtered por resolveRunFiltered", () => {
    const readCalls = indexSrc.match(/resolveReadTool\(/g) ?? [];
    const runCalls = indexSrc.match(/resolveRunFiltered\(/g) ?? [];
    expect(readCalls).toHaveLength(4);
    expect(runCalls).toHaveLength(1);
  });
});

describe("resolveRunFiltered — cascata do fast_delegate", () => {
  const all: (e: Engine) => boolean = () => true;

  it("sem param nem env, usa a cascata (codex GPT-6 Luna medium primeiro)", () => {
    expect(resolveRunFiltered({}, {}, all, false)).toEqual({
      engine: "codex",
      model: "gpt-6-luna",
      effort: "medium",
    });
  });

  it("pula o primeiro da cascata quando está ausente ou unhealthy", () => {
    expect(resolveRunFiltered({}, {}, (e) => e !== "codex", false)).toEqual({
      skipped: [{ engine: "codex", cause: "missing" }],
      engine: "claude",
      model: "claude-haiku-5-5",
      effort: "medium",
    });
    expect(resolveRunFiltered({}, {}, (e) => e !== "codex" && e !== "claude", false)).toEqual({
      skipped: [
        { engine: "codex", cause: "missing" },
        { engine: "claude", cause: "missing" },
      ],
      engine: "opencode",
      model: "openrouter/inception/mercury-2",
      effort: undefined,
    });
    expect(resolveRunFiltered({}, {}, all, false, { codex: 0.29, claude: 0.8 })).toEqual({
      skipped: [{ engine: "codex", cause: "failures" }],
      engine: "claude",
      model: "claude-haiku-5-5",
      effort: "medium",
    });
  });

  it("parâmetro engine vence a cascata", () => {
    expect(resolveRunFiltered({ engine: "grok" }, {}, all, false)).toEqual({
      engine: "grok",
      model: undefined,
      effort: undefined,
    });
    expect(resolveRunFiltered({ engine: "claude", model: "haiku" }, {}, all, false)).toEqual({
      engine: "claude",
      model: "haiku",
      effort: undefined,
    });
  });

  it("env POLYAGENT_RUN_FILTERED_ENGINE vence a cascata", () => {
    const env = { POLYAGENT_RUN_FILTERED_ENGINE: "grok" };
    expect(resolveRunFiltered({}, env, all, false)).toEqual({
      engine: "grok",
      model: undefined,
      effort: undefined,
    });
  });

  it("parâmetro engine vence a env da tool, que vence a cascata", () => {
    const env = { POLYAGENT_RUN_FILTERED_ENGINE: "grok" };
    expect(resolveRunFiltered({ engine: "claude" }, env, all, false).engine).toBe("claude");
  });

  it("env POLYAGENT_RUN_FILTERED_MODEL vence o modelo da cascata", () => {
    const env = { POLYAGENT_RUN_FILTERED_MODEL: "custom-model" };
    expect(resolveRunFiltered({}, env, all, false)).toEqual({
      engine: "codex",
      model: "custom-model",
      effort: "medium",
    });
  });

  it("parâmetro model vence env e cascata", () => {
    const env = { POLYAGENT_RUN_FILTERED_MODEL: "from-env" };
    expect(resolveRunFiltered({ model: "from-param" }, env, all, false).model).toBe("from-param");
  });

  it("POLYAGENT_EXPLORE_MODEL não é o default do run_filtered (só da cascata / override codex)", () => {
    const env = { POLYAGENT_EXPLORE_MODEL: "gpt-6-sol" };
    expect(resolveRunFiltered({}, env, all, false).model).toBe("gpt-6-luna");
  });

  it("cascata não esbarra em assertReadOnlyEngine — aceita grok com sandbox desligado", () => {
    expect(resolveRunFiltered({}, {}, (e) => e === "grok", false, undefined, false)).toEqual({
      skipped: [
        { engine: "codex", cause: "missing" },
        { engine: "claude", cause: "missing" },
        { engine: "opencode", cause: "missing" },
      ],
      engine: "grok",
      model: "grok-4.5",
      effort: "low",
    });
  });

  it("override explícito aceita qualquer engine, inclusive com sandbox desligado", () => {
    for (const engine of Object.keys(ENGINE_CAPABILITIES) as Engine[]) {
      expect(resolveRunFiltered({ engine }, {}, all, false, undefined, false).engine).toBe(engine);
    }
  });

  it("as três de leitura NÃO usam a cascata — continuam em codex + EXPLORE_MODEL", () => {
    for (const tool of ["explore", "read_slice", "web_lookup"] as const) {
      expect(resolveAuxTool(tool, {}, {}, true)).toEqual({
        engine: "codex",
        model: "gpt-6-luna",
        effort: "medium",
      });
    }
  });
});
