import { describe, expect, it } from "vitest";
import { engineHealthy, TIERS } from "../src/cli.js";
import { estimateSurfaceTokens, estimateTokens, fixedCostTotal, HOST_SERVER_ALIAS, hookDisabled, measureToolCost, renderDoctor, savingsVerdict, skillListingChars } from "../src/doctor.js";

describe("savingsVerdict", () => {
  it("diz que poupa custo do host quando o codex está saudável", () => {
    const v = savingsVerdict(["codex", "claude"], []);
    // O nome diz o setup (codex titular), não uma economia provada: o texto ressalva o lote e a cota.
    expect(v.verdict).toBe("codex-primary");
    expect(v.headline).toContain("tarefa média");
    expect(v.headline).toContain("não está demonstrada");
  });

  it("lote: -40% a -45% no host com 6 de 6 entregas certas, depois da reavaliação (issue #109)", () => {
    const v = savingsVerdict(["codex", "claude"], []);
    expect(v.headline).toContain("lote (-40% a -45%");
    expect(v.headline).toContain("6 de 6");
    expect(v.headline).not.toContain("3 de 6");
    expect(v.headline).toContain("+67%");
    expect(v.headline).toContain("custo do worker");
  });

  it("não atribui ao middle de hoje o resultado medido com o GPT-6.1 Sol", () => {
    const v = savingsVerdict(["codex", "claude"], []);
    expect(v.headline).not.toContain("no nível middle poupou");
    expect(v.headline).toContain("GPT-6.1 Sol");
    expect(v.headline).toContain(`middle atual (${TIERS.middle.primary.model})`);
  });

  it("diz com todas as letras que não poupa cota quando só há claude", () => {
    const v = savingsVerdict(["claude"], []);
    expect(v.verdict).toBe("no-saving");
    expect(v.headline).toContain("não poupa cota");
    expect(v.reasons.join(" ")).toContain("mesma assinatura");
  });

  it("trata codex sem saúde como sem economia e explica a causa", () => {
    const v = savingsVerdict(["codex", "claude"], ["codex"]);
    expect(v.verdict).toBe("no-saving");
    expect(v.reasons.join(" ")).toContain("codex");
  });

  it("aponta engines fora dos níveis como uso só com engine explícita", () => {
    const v = savingsVerdict(["claude", "grok"], []);
    expect(v.verdict).toBe("no-saving");
    expect(v.reasons.join(" ")).toContain("engine");
  });

  it("não alega mesma assinatura quando nem codex nem claude servem aos níveis", () => {
    const v = savingsVerdict(["codex"], ["codex"]);
    expect(v.verdict).toBe("no-engine");
    expect(v.headline).not.toContain("mesma assinatura");
    expect(v.headline).toContain("níveis");
  });

  it("só grok instalado: níveis indisponíveis, grok só com engine explícita", () => {
    const v = savingsVerdict(["grok"], []);
    expect(v.verdict).toBe("no-engine");
    expect(`${v.headline} ${v.reasons.join(" ")}`).not.toContain("mesma assinatura");
    expect(v.reasons.join(" ")).toContain("engine");
  });

  it("avisa quando nenhuma engine foi encontrada", () => {
    expect(savingsVerdict([], []).verdict).toBe("no-engine");
  });
});

describe("estimateTokens e renderDoctor", () => {
  it("estima tokens por 2,5 caracteres, arredondando para cima", () => {
    expect(estimateTokens(10047)).toBe(4019);
    expect(estimateTokens(0)).toBe(0);
  });

  it("bate com a medição real do claude -p em 2026-12-14 (full +4.156, minimal +2.881)", () => {
    // research/2026-12-14-custo-fixo-sem-delegar.md: 10.047 e 6.817 caracteres medidos pelo doctor.
    expect(Math.abs(estimateSurfaceTokens(10047) - 4156) / 4156).toBeLessThan(0.03);
    expect(Math.abs(estimateSurfaceTokens(6817) - 2881) / 2881).toBeLessThan(0.03);
  });

  it("conta prosa (hook, listagem da skill) a 4 caracteres por token, fora da calibração dos schemas", () => {
    // 10047 a 2,5 = 4019; 1131 de prosa a 4 = 283; mais 190.
    expect(estimateSurfaceTokens(10047, 1131)).toBe(4492);
  });

  it("marca o custo fixo como estimativa e mostra o veredito", () => {
    const text = renderDoctor({
      engines: [{ engine: "codex", installed: true, healthy: true }],
      verdict: savingsVerdict(["codex"], []),
      fixedCost: { alwaysLoadChars: 13907, instructionsChars: 2414, hookChars: 2979 },
    });
    expect(text).toContain("estimativa");
    expect(text).toContain("codex");
    expect(text).toContain("19300");
    // Schemas + instruções (16321) a 2,5 = 6529; hook (2979, prosa) a 4 = 745; mais 190 do Claude Code.
    expect(text).toContain("cerca de 7464 tokens");
    expect(text).toContain("em cada requisição");
    // Fração em contextos de referência, não na mediana de um usuário só: 7464/50000 e 7464/250000.
    expect(text).toContain("14,9% numa requisição de 50 mil tokens");
    expect(text).toContain("3,0% numa de 250 mil");
    expect(text).not.toContain("mantenedor");
  });

  it("mede e detalha só a descrição e o JSON do inputSchema de cada tool", () => {
    const cost = measureToolCost({
      name: "example",
      description: "short",
      inputSchema: { type: "object", properties: {} },
      _meta: { "anthropic/alwaysLoad": true },
    });
    expect(cost).toEqual({ name: "example", descriptionChars: 5, schemaChars: 33 });
    const text = renderDoctor({
      engines: [],
      verdict: savingsVerdict([], []),
      fixedCost: { alwaysLoadChars: 38, alwaysLoadBreakdown: [cost], instructionsChars: 10, hookChars: 1 },
    });
    expect(text).toContain("49 caracteres");
    expect(text).toContain("example: 5 descrição + 33 schema");
  });
});

describe("listagem da skill servida pelo MCP (issue #121)", () => {
  it("conta o nome como o host lista, com o prefixo do servidor", () => {
    expect(HOST_SERVER_ALIAS).toBe("polyagent");
    // "polyagent:polyagent" (19) + "abc" (3)
    expect(skillListingChars([{ name: "polyagent", description: "abc" }])).toBe(22);
  });

  it("soma nome + descrição da skill ao total do custo fixo", () => {
    expect(fixedCostTotal({ alwaysLoadChars: 100, instructionsChars: 20, hookChars: 3, skillListingChars: 509 })).toBe(632);
    expect(fixedCostTotal({ alwaysLoadChars: 100, instructionsChars: 20, hookChars: 3 })).toBe(123);
  });

  it("mostra a listagem da skill como linha própria no relatório", () => {
    const text = renderDoctor({
      engines: [],
      verdict: savingsVerdict(["codex"], []),
      fixedCost: { alwaysLoadChars: 100, instructionsChars: 20, hookChars: 3, skillListingChars: 509 },
    });
    expect(text).toContain("632 caracteres");
    expect(text).toContain("listagem de skills): 509");
  });
});

describe("saúde igual à do roteador e hook desligado", () => {
  it("aceita engine com cota antiga em probe, como o roteador", () => {
    expect(engineHealthy("codex", { codex: { score: 0.1, cause: "quota", probe: true } })).toBe(true);
    expect(engineHealthy("codex", { codex: { score: 0.1, cause: "quota", probe: false } })).toBe(false);
  });

  it("reconhece POLYAGENT_HOOK_MODE=off sem diferenciar maiúsculas", () => {
    expect(hookDisabled("OFF")).toBe(true);
    expect(hookDisabled("nudge")).toBe(false);
    expect(hookDisabled(undefined)).toBe(false);
  });

  it("não soma o hook ao custo fixo quando ele está desligado", () => {
    const text = renderDoctor({
      engines: [],
      verdict: savingsVerdict(["codex"], []),
      fixedCost: { alwaysLoadChars: 13907, instructionsChars: 2414, hookChars: 0, hookDisabled: true },
    });
    expect(text).toContain("16321");
    expect(text).toContain("desligado");
  });
});

describe("perfil no doctor", () => {
  it("mostra o perfil em uso e quanto o minimal tiraria, como estimativa", () => {
    const text = renderDoctor({
      engines: [],
      verdict: savingsVerdict(["codex"], []),
      fixedCost: {
        alwaysLoadChars: 13907, instructionsChars: 2414, hookChars: 2979,
        profile: "full", minimalAlwaysLoadChars: 9388,
      },
    });
    expect(text).toContain("Perfil: full");
    expect(text).toContain("POLYAGENT_PROFILE=minimal");
    expect(text).toContain("4519");
    expect(text).toContain("cerca de 1808 tokens");
  });

  it("no perfil minimal não oferece trocar para minimal", () => {
    const text = renderDoctor({
      engines: [],
      verdict: savingsVerdict(["codex"], []),
      fixedCost: {
        alwaysLoadChars: 9388, instructionsChars: 2414, hookChars: 2979,
        profile: "minimal", minimalAlwaysLoadChars: 9388,
      },
    });
    expect(text).toContain("Perfil: minimal");
    expect(text).not.toContain("tiraria");
  });
});
