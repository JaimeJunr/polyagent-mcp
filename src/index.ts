#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { sandboxPreflight } from "./cli.js";
import { CLAUDE_MD_BOOT_SYNC, CLAUDE_MD_PATH, nodeClaudeMdFs, PACKAGE_VERSION, renderPolyagentBlock, syncClaudeMd } from "./claudeMd.js";
import { createPolyagentServer, loadSkillCatalog } from "./server.js";
import { nodeSkillFs, renderPolyagentSkill, SKILL_BOOT_SYNC, SKILL_ROOTS, syncSkill } from "./skill.js";

// Só o boot mora aqui; o registro das tools está em server.ts (issue #118).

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

const skillCatalog = await loadSkillCatalog();

// Sem `onerror` o serveStdio descarta em silêncio a falha da fábrica ou do connect; o stderr não é o
// canal MCP, então registrar ali é seguro.
serveStdio(() => createPolyagentServer(skillCatalog), {
  onerror: (error) => process.stderr.write(`polyagent-mcp: ${error.stack ?? error.message}\n`),
});
