#!/usr/bin/env node
import { PACKAGE_VERSION } from "./claudeMd.js";
import { nodeSkillFs, renderPolyagentSkill, SKILL_ROOTS, syncSkill } from "./skill.js";

// Instalação explícita da skill gerenciada em cada raiz (Claude Code e clientes AGENTS-aware).
// `--dry-run` mostra o resultado sem gravar.
const dryRun = process.argv.includes("--dry-run");
const skill = renderPolyagentSkill(PACKAGE_VERSION);

for (const root of SKILL_ROOTS) {
  const result = syncSkill(root, dryRun ? "dry-run" : "install", skill, nodeSkillFs);
  console.log(`${result.path}: ${result.action}${result.reason ? ` (${result.reason})` : ""}`);
}
// Issue #121: o host com a extensão de Skills do MCP já recebe a skill sem instalar; instalar em
// ~/.claude/skills faz o Claude Code listar duas cópias, e a listagem entra no custo fixo de cada sessão.
console.log(
  "\nNota: o Claude Code 2.1.331+ já recebe esta skill do próprio servidor, como `polyagent:polyagent`. "
  + "Com a cópia em ~/.claude/skills ele lista as duas; apague essa cópia se o seu host já mostra a do servidor. "
  + "~/.agents/skills continua servindo hosts sem a extensão de Skills do MCP.",
);
if (dryRun) console.log(`\n${skill}`);
