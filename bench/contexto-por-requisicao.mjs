// Tamanho do contexto por requisição nas sessões reais do Claude Code (estudo
// research/2026-12-14-custo-fixo-sem-delegar.md). Só leitura; nada sai da máquina.
// Uso:
//   node bench/contexto-por-requisicao.mjs --desde 2026-12-08T02:15Z --ate 2026-12-15T02:15Z [--dir ~/.claude/projects]
// Conta as respostas do assistente com `timestamp` na janela, nos transcripts de nível superior de
// cada projeto (subagentes ficam de fora), deduplicadas por (id da mensagem, requestId) entre todos
// os arquivos: sessão retomada ou bifurcada copia o histórico e contaria a mesma resposta duas vezes.
// Tamanho = input_tokens + cache_creation_input_tokens + cache_read_input_tokens.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function topLevelTranscripts(dir, sinceMs) {
  const files = [];
  for (const project of readdirSync(dir, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    for (const f of readdirSync(join(dir, project.name), { withFileTypes: true })) {
      const path = join(dir, project.name, f.name);
      // Arquivo modificado antes do início da janela não tem mensagem dentro dela.
      if (f.isFile() && f.name.endsWith(".jsonl") && statSync(path).mtimeMs >= sinceMs) files.push(path);
    }
  }
  return files;
}

function requestSizes(files, sinceMs, untilMs) {
  const seen = new Set();
  const sizes = [];
  for (const file of files) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      const u = d?.type === "assistant" ? d.message?.usage : undefined;
      const t = Date.parse(d?.timestamp ?? "");
      if (!u || Number.isNaN(t) || t < sinceMs || t >= untilMs) continue;
      const key = `${d.message?.id}|${d.requestId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const size = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (size > 0) sizes.push(size);
    }
  }
  return sizes.sort((a, b) => a - b);
}

const since = Date.parse(arg("--desde", ""));
const until = Date.parse(arg("--ate", new Date().toISOString()));
if (Number.isNaN(since) || Number.isNaN(until)) {
  throw new Error(`invalid window: received --desde ${arg("--desde")} --ate ${arg("--ate")}, expected ISO dates`);
}
const sizes = requestSizes(topLevelTranscripts(arg("--dir", join(homedir(), ".claude/projects")), since), since, until);
console.log(`requisições: ${sizes.length}`);
for (const q of [10, 25, 50, 75, 90]) console.log(`p${q} ${sizes[Math.floor((sizes.length * q) / 100)]}`);
