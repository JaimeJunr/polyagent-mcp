import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { Tool } from "@modelcontextprotocol/server";

export interface ServerSurface {
  tools: Tool[];
  instructions: string;
}

// Sobe uma cópia do servidor só para ler tools e instruções. CLAUDE_MD/SKILL=off garantem que ela
// nunca escreva no CLAUDE.md nem nas skills. Usada pelo doctor e pelo teste-catraca.
export async function readServerSurface(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ServerSurface> {
  const client = new Client({ name: "polyagent-surface", version: "0" });
  const transport = new StdioClientTransport({
    command,
    args,
    env: { ...env, POLYAGENT_CLAUDE_MD: "off", POLYAGENT_SKILL: "off" } as Record<string, string>,
  });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    return { tools, instructions: client.getInstructions() ?? "" };
  } finally {
    await client.close();
  }
}
