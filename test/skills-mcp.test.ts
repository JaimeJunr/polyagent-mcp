import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PACKAGE_VERSION } from "../src/claudeMd.js";
import { renderPolyagentSkill, SKILL_NAME } from "../src/skill.js";

// Issue #119: a skill vem do próprio servidor (extensão de Skills do MCP), sem `install-skill`.
const require = createRequire(import.meta.url);
// O Claude Code negocia como `auto`; aqui o pino força a era nova e falha se o servidor não a oferecer.
const client = new Client({ name: "polyagent-skills-test", version: "0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });

beforeAll(async () => {
  const env = { ...process.env, POLYAGENT_SANDBOX: "off", POLYAGENT_CLAUDE_MD: "off", POLYAGENT_SKILL: "off" };
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [require.resolve("tsx/cli"), fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    env: env as Record<string, string>,
  }));
}, 15_000);

afterAll(() => client.close());

// O Claude Code só pede `skills/get` em conexão 2026-07-28 ou mais nova (lido no binário 2.1.332);
// `serveStdio` anuncia essa revisão em `server/discover`.
it("negocia o protocolo 2026-07-28", () => {
  expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
});

it("declara a extensão de skills e lista a skill polyagent", async () => {
  const skills = new SkillsClient(client);
  expect(skills.supported).toBe(true);
  const listing = await skills.list();
  expect(listing.invalid).toEqual([]);
  expect(listing.skills.map((skill) => skill.frontmatter.name)).toEqual([SKILL_NAME]);
});

it("entrega o mesmo SKILL.md do install-skill, com digest verificado", async () => {
  const skills = new SkillsClient(client);
  const [skill] = (await skills.list()).skills;
  const file = await skills.read(skill);
  expect(file.verified).toBe(true);
  expect(file.text).toBe(renderPolyagentSkill(PACKAGE_VERSION));
});

it("a skill não acrescenta tool: continuam 11 (a listagem dela conta no custo fixo, issue #121)", async () => {
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(11);
});
