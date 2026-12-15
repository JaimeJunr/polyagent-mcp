import type { Tool } from "@modelcontextprotocol/server";
import { beforeAll, expect, it } from "vitest";
import { sessionStartContext } from "../hooks/prefer-polyagent.mjs";
import { AA_LINE, tierLine } from "../src/claudeMd.js";
import { LEVELS } from "../src/cli.js";
import { fixedCostTotal, isAlwaysLoaded, measureToolCost, skillListingChars, toolCostChars } from "../src/doctor.js";
import { PROFILE_ALWAYS_LOAD } from "../src/profile.js";
import { readServerSurface, type ServedSkill } from "../src/serverSurface.js";
import { SKILL_NAME } from "../src/skill.js";

// O teto só desce. Para aumentá-lo, registre a justificativa em research/ (issue #117).
// Subiu de 11_000 só porque a listagem da skill servida pelo MCP passou a contar (issue #121):
// research/2026-12-14-custo-fixo-listagem-skill.md.
const FIXED_COST_CEILING = 11_600;

let alwaysLoad: Tool[];
let instructions: string;
let skills: ServedSkill[];
let hook: string;

// Em processo (issue #118): sem subir servidor, sem preflight do bwrap.
beforeAll(async () => {
  const surface = await readServerSurface("full");
  alwaysLoad = surface.tools.filter(isAlwaysLoaded);
  instructions = surface.instructions;
  skills = surface.skills;
  hook = sessionStartContext();
});

it("mantém o custo fixo do perfil full abaixo do teto", () => {
  const total = fixedCostTotal({
    alwaysLoadChars: toolCostChars(alwaysLoad.map(measureToolCost)),
    instructionsChars: instructions.length,
    hookChars: hook.length,
    skillListingChars: skillListingChars(skills),
  });
  expect(total, `${alwaysLoad.length} tools + instruções + hook + listagem da skill`).toBeLessThanOrEqual(FIXED_COST_CEILING);
});

it("conta a skill servida pelo MCP, com descrição não vazia", () => {
  expect(skills.map((skill) => skill.name)).toEqual([SKILL_NAME]);
  expect(skills[0]!.description.length).toBeGreaterThan(0);
});

it("mantém as tools alwaysLoad do perfil full", () => {
  expect(alwaysLoad.map((tool) => tool.name).sort()).toEqual([...PROFILE_ALWAYS_LOAD.full].sort());
});

it("publica o bloco AA uma vez no custo fixo, em delegate.level", () => {
  const delegate = alwaysLoad.find((tool) => tool.name === "delegate");
  const levelSchema = delegate?.inputSchema.properties?.level as { description?: string } | undefined;
  expect(levelSchema?.description).toContain(AA_LINE);
  expect(levelSchema?.description).toContain(tierLine());
  expect(levelSchema?.description).toContain('{"level": "<name>"}');
  for (const level of LEVELS) expect(levelSchema?.description).toContain(`"${level}"`);
  const surface = [instructions, hook, ...alwaysLoad.flatMap((tool) => [tool.description, JSON.stringify(tool.inputSchema)])];
  expect(surface.join("\n").match(/AA coding index/g)).toHaveLength(1);
});
