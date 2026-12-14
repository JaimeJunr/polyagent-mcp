import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Tool } from "@modelcontextprotocol/server";
import { beforeAll, expect, it } from "vitest";
import { sessionStartContext } from "../hooks/prefer-polyagent.mjs";
import { AA_LINE, tierLine } from "../src/claudeMd.js";
import { LEVELS } from "../src/cli.js";
import { fixedCostTotal, isAlwaysLoaded, measureToolCost, toolCostChars } from "../src/doctor.js";
import { PROFILE_ALWAYS_LOAD } from "../src/profile.js";
import { readServerSurface } from "../src/serverSurface.js";

// O teto só desce. Para aumentá-lo, registre a justificativa em research/ (issue #117).
const FIXED_COST_CEILING = 11_000;

const require = createRequire(import.meta.url);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  POLYAGENT_PROFILE: "full",
  // Só o preflight depende do bwrap; as descrições são estáticas, então a superfície medida é a mesma.
  POLYAGENT_SANDBOX: "off",
};
delete env.POLYAGENT_HOOK_MODE;

let alwaysLoad: Tool[];
let instructions: string;
let hook: string;

beforeAll(async () => {
  const surface = await readServerSurface(
    process.execPath,
    [require.resolve("tsx/cli"), fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    env,
  );
  alwaysLoad = surface.tools.filter(isAlwaysLoaded);
  instructions = surface.instructions;
  hook = sessionStartContext();
}, 15_000);

it("mantém o custo fixo do perfil full abaixo do teto", () => {
  const total = fixedCostTotal({
    alwaysLoadChars: toolCostChars(alwaysLoad.map(measureToolCost)),
    instructionsChars: instructions.length,
    hookChars: hook.length,
  });
  expect(total, `${alwaysLoad.length} tools + instruções + hook`).toBeLessThanOrEqual(FIXED_COST_CEILING);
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
