import type { Tool } from "@modelcontextprotocol/server";
import { TIERS, type Engine } from "./cli.js";
import type { Profile } from "./profile.js";

// Lógica pura do `doctor`: veredito de economia e texto do relatório. Toda I/O (achar binários,
// ler o log, montar o servidor em processo para medir o custo fixo) fica em doctorCli.ts.

export type Verdict = "codex-primary" | "no-saving" | "no-engine";

export interface SavingsVerdict {
  verdict: Verdict;
  headline: string;
  reasons: string[];
}

export interface EngineStatus {
  engine: Engine;
  installed: boolean;
  healthy: boolean;
}

export interface FixedCost {
  alwaysLoadChars: number;
  alwaysLoadBreakdown?: ToolCost[];
  instructionsChars: number;
  /** null quando o hook não vem com a instalação (o pacote npm publica só dist/). */
  hookChars: number | null;
  /** POLYAGENT_HOOK_MODE=off: o hook não emite nada, então não entra no custo. */
  hookDisabled?: boolean;
  profile?: Profile;
  /** Schemas que o perfil minimal manteria sempre carregados; base do "tiraria N". */
  minimalAlwaysLoadChars?: number;
  /** Nome + descrição das skills servidas pelo MCP: o host com a extensão as lista em toda sessão (issue #121). */
  skillListingChars?: number;
}

export interface ToolCost {
  name: string;
  descriptionChars: number;
  schemaChars: number;
}

export function isAlwaysLoaded(tool: Tool): boolean {
  return tool._meta?.["anthropic/alwaysLoad"] === true;
}

export function measureToolCost(tool: Tool): ToolCost {
  return {
    name: tool.name,
    descriptionChars: (tool.description ?? "").length,
    schemaChars: JSON.stringify(tool.inputSchema).length,
  };
}

export function toolCostChars(costs: ToolCost[]): number {
  return costs.reduce((sum, cost) => sum + cost.descriptionChars + cost.schemaChars, 0);
}

// O host lista a skill do MCP como `<alias do servidor>:<nome>` (`polyagent:polyagent` no Claude Code).
// O alias é o nome que o usuário dá ao servidor na config do host; INSTALL.md documenta `polyagent`.
export const HOST_SERVER_ALIAS = "polyagent";

export function skillListingChars(skills: { name: string; description: string }[], alias = HOST_SERVER_ALIAS): number {
  return skills.reduce((sum, skill) => sum + `${alias}:${skill.name}`.length + skill.description.length, 0);
}

// Uma só fórmula para o doctor e para o teste-catraca (test/fixed-cost.test.ts).
export function fixedCostTotal(
  fixed: Pick<FixedCost, "alwaysLoadChars" | "instructionsChars" | "hookChars" | "skillListingChars">,
): number {
  return fixed.alwaysLoadChars + fixed.instructionsChars + (fixed.hookChars ?? 0) + (fixed.skillListingChars ?? 0);
}

export function hookDisabled(mode: string | undefined): boolean {
  return (mode ?? "").trim().toLowerCase() === "off";
}

export interface DoctorReport {
  engines: EngineStatus[];
  verdict: SavingsVerdict;
  /** null quando o servidor não subiu; `fixedCostError` explica o motivo. */
  fixedCost: FixedCost | null;
  fixedCostError?: string;
}

/**
 * Calibração contra o `claude -p` real (research/2026-12-14-custo-fixo-sem-delegar.md): perfil full
 * (10.047 caracteres) somou 4.156 tokens por requisição, minimal (6.817) 2.881. O ajuste de dois pontos
 * dá ~2,5 caracteres por token (schemas JSON tokenizam mais denso que prosa; a razão antiga, 4, dava
 * ~1,65× menos) e ~190 tokens que não crescem com a superfície (busca de tools e lista das adiadas do
 * Claude Code, que o doctor não enxerga). Medido com Sonnet 5.5; outra família pode contar diferente.
 */
export const CHARS_PER_TOKEN = 2.5;
export const DEFERRED_TOOLS_OVERHEAD_TOKENS = 190;
/** Prosa (texto do hook, listagem da skill) ficou fora da calibração: segue a aproximação usual de 4. */
export const PROSE_CHARS_PER_TOKEN = 4;
/**
 * Contextos de referência para a fração do custo fixo. A mediana medida nas sessões do mantenedor
 * (267 mil tokens por requisição, mesmo estudo) não vale para todo usuário, então mostramos uma
 * sessão curta e uma longa.
 */
export const REFERENCE_CONTEXT_TOKENS = [50_000, 250_000] as const;

/** Estimativa por caracteres, nunca contagem do tokenizer. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/**
 * Tokens que a superfície inteira acrescenta a cada requisição, com a parte fixa do host.
 * `schemaChars` = descrições + schemas + instruções (calibrados); `proseChars` = hook + listagem da skill.
 */
export function estimateSurfaceTokens(schemaChars: number, proseChars = 0): number {
  return estimateTokens(schemaChars) + Math.ceil(proseChars / PROSE_CHARS_PER_TOKEN) + DEFERRED_TOOLS_OVERHEAD_TOKENS;
}

function percent(part: number, whole: number): string {
  return `${((part / whole) * 100).toFixed(1).replace(".", ",")}%`;
}

function referenceShares(tokens: number): string {
  const [short, long] = REFERENCE_CONTEXT_TOKENS;
  return `${percent(tokens, short)} numa requisição de ${short / 1000} mil tokens, ${percent(tokens, long)} numa de ${long / 1000} mil`;
}

/**
 * Os três níveis têm Codex como titular e a reserva é o Claude (a mesma assinatura do host).
 * Sem Codex saudável, delegar por nível não poupa cota. Números: research/2026-11-15-limiar-tamanho.md
 * (adendo com o worker middle), medidos em custo de API do host; a economia de cota da assinatura NÃO
 * está demonstrada. O "3 de 6" do lote era falha do check do harness, não do worker: reavaliado, 6 de 6
 * com Luna e com Sol (issue #109, research/2026-12-14-lote-delegado-reprovado.md).
 */
export function savingsVerdict(installed: Engine[], unhealthy: Engine[]): SavingsVerdict {
  const usable = installed.filter((e) => !unhealthy.includes(e));
  if (installed.length === 0) {
    return {
      verdict: "no-engine",
      headline: "Nenhuma engine encontrada: o polyagent não consegue delegar nada neste setup.",
      reasons: ["Instale ao menos o codex (recomendado) ou o claude e rode o doctor de novo."],
    };
  }
  if (usable.includes("codex")) {
    return {
      verdict: "codex-primary",
      headline: "Num teste com o GPT-6 Luna e o GPT-6.1 Sol como worker, delegar poupou custo do host em tarefa média "
        + "(-27% a -31%) e em lote (-40% a -45%), com 6 de 6 entregas certas; o middle atual "
        + `(${TIERS.middle.primary.model}) não foi medido. Em tarefa minúscula custa mais (+67%). Só o host foi medido: `
        + "o custo do worker ficou de fora e a economia de cota da assinatura não está demonstrada.",
      reasons: ["O codex é o titular dos três níveis e é uma assinatura diferente da do host."],
    };
  }
  const extra = usable.filter((e) => e !== "claude" && e !== "cursor");
  const explicit = extra.length > 0
    ? [`${extra.join(", ")} só entra com \`engine\` explícito no delegate; não faz parte dos níveis.`]
    : [];
  if (!usable.includes("claude")) {
    // Nem titular nem reserva: o roteador por nível lança erro, não cai na assinatura do host.
    return {
      verdict: "no-engine",
      headline: "Nenhum nível consegue delegar neste setup: não há codex nem claude saudável para os níveis.",
      reasons: [
        installed.includes("codex") ? "O codex está instalado mas sem saúde (cota ou falhas recentes)." : "Instale o codex (recomendado) ou o claude.",
        ...explicit,
      ],
    };
  }
  return {
    verdict: "no-saving",
    headline: "Com este setup o polyagent não poupa cota: o worker usa a mesma assinatura do host.",
    reasons: [
      installed.includes("codex")
        ? "O codex está instalado mas sem saúde (cota ou falhas recentes): os níveis caem na reserva."
        : "Sem o codex, os três níveis dependem da reserva.",
      "A reserva é o claude, a mesma assinatura do host: o worker gasta a cota que você queria poupar.",
      ...explicit,
    ],
  };
}

function fixedCostLines(fixed: FixedCost | null, error?: string): string[] {
  if (!fixed) return [`Custo fixo: não medido (${error ?? "servidor não subiu"}).`];
  const total = fixedCostTotal({ ...fixed, hookChars: fixed.hookDisabled ? 0 : fixed.hookChars });
  const prose = (fixed.hookDisabled ? 0 : fixed.hookChars ?? 0) + (fixed.skillListingChars ?? 0);
  const tokens = estimateSurfaceTokens(total - prose, prose);
  return [
    `Custo fixo em cada requisição (estimativa: ${CHARS_PER_TOKEN.toString().replace(".", ",")} caracteres por token nos schemas, `
      + `${PROSE_CHARS_PER_TOKEN} na prosa, + ${DEFERRED_TOOLS_OVERHEAD_TOKENS} do Claude Code): ${total} caracteres, `
      + `cerca de ${tokens} tokens; ${referenceShares(tokens)}.`,
    `  descrições + schemas das tools sempre carregadas: ${fixed.alwaysLoadChars}`,
    ...(fixed.alwaysLoadBreakdown ?? []).map(({ name, descriptionChars, schemaChars }) =>
      `    ${name}: ${descriptionChars} descrição + ${schemaChars} schema`),
    `  instruções do servidor: ${fixed.instructionsChars}`,
    `  texto do hook no início da sessão: ${fixed.hookDisabled ? "desligado (POLYAGENT_HOOK_MODE=off)" : fixed.hookChars ?? "não instalado"}`,
    ...(fixed.skillListingChars === undefined ? [] : [
      `  nome + descrição da skill servida pelo MCP (listagem de skills): ${fixed.skillListingChars}`,
    ]),
    ...profileLines(fixed),
  ];
}

function profileLines(fixed: FixedCost): string[] {
  if (!fixed.profile) return [];
  const lines = [`Perfil: ${fixed.profile}`];
  const saved = fixed.minimalAlwaysLoadChars === undefined ? 0 : fixed.alwaysLoadChars - fixed.minimalAlwaysLoadChars;
  if (fixed.profile === "full" && saved > 0) {
    lines.push(`  POLYAGENT_PROFILE=minimal tiraria ${saved} caracteres (cerca de ${estimateTokens(saved)} tokens, estimativa): `
      + "pouco perto de um contexto grande, e web_lookup, fan_out e rate passam a ser carregadas só sob demanda.");
  }
  return lines;
}

export function renderDoctor(report: DoctorReport): string {
  const engineLines = report.engines.map((e) => {
    const state = !e.installed ? "não encontrada" : e.healthy ? "ok" : "sem saúde";
    return `  ${e.engine.padEnd(9)} ${state}`;
  });
  return [
    "polyagent doctor",
    "",
    "Engines:",
    ...engineLines,
    "",
    `Veredito: ${report.verdict.headline}`,
    ...report.verdict.reasons.map((r) => `  - ${r}`),
    "",
    ...fixedCostLines(report.fixedCost, report.fixedCostError),
  ].join("\n");
}
