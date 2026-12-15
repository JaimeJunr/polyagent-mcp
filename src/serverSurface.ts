import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import type { Tool } from "@modelcontextprotocol/server";
import type { Profile } from "./profile.js";
import { createPolyagentServer, loadSkillCatalog } from "./server.js";

export interface ServedSkill {
  name: string;
  description: string;
}

export interface ServerSurface {
  tools: Tool[];
  instructions: string;
  /** O que um host com a extensão de Skills do MCP lista em toda sessão (issue #121). */
  skills: ServedSkill[];
}

// Monta o servidor em processo (issue #118) e lê o que um host veria: tools, instruções e a listagem
// de skills. Não sobe processo, não passa pelo preflight do bwrap nem pelos syncs de boot (index.ts).
// Usada pelo doctor e pelo teste-catraca.
export async function readServerSurface(profile?: Profile): Promise<ServerSurface> {
  const server = createPolyagentServer(await loadSkillCatalog(), profile);
  const client = new Client({ name: "polyagent-surface", version: "0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    const listing = await new SkillsClient(client).list();
    const skills = listing.skills.map((skill) => ({
      name: String(skill.frontmatter.name ?? ""),
      description: String(skill.frontmatter.description ?? ""),
    }));
    return { tools, instructions: client.getInstructions() ?? "", skills };
  } finally {
    // Fecha os dois lados mesmo quando o connect falhou; fechar o que não conectou não lança.
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
