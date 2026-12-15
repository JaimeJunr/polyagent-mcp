// Tamanho do contexto por requisição nas sessões reais do Claude Code (estudo
// research/2026-12-14-custo-fixo-sem-delegar.md). Só leitura; nada sai da máquina.
// Uso:
//   node bench/contexto-por-requisicao.mjs --desde 2026-12-08T02:15Z --ate 2026-12-15T02:15Z [--dir ~/.claude/projects]
// Conta as respostas do assistente com `timestamp` na janela [desde, ate), nos transcripts de nível
// superior de cada projeto (subagentes ficam de fora), deduplicadas por (id da mensagem, requestId)
// entre todos os arquivos: sessão retomada ou bifurcada copia o histórico e contaria a mesma resposta
// duas vezes. Tamanho = input_tokens + cache_creation_input_tokens + cache_read_input_tokens.
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export function parseWindow(argv, now = Date.now()) {
  const value = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const rawSince = value('--desde');
  const rawUntil = value('--ate');
  const since = Date.parse(rawSince ?? '');
  const until = rawUntil === undefined ? now : Date.parse(rawUntil);
  if (Number.isNaN(since) || Number.isNaN(until) || since >= until) {
    throw new Error(`invalid window: received --desde ${rawSince} --ate ${rawUntil ?? 'now'}, expected ISO dates with desde < ate`);
  }
  return { since, until, dir: value('--dir') ?? join(homedir(), '.claude/projects') };
}

export function topLevelTranscripts(dir, sinceMs) {
  const files = [];
  for (const project of readdirSync(dir, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    for (const f of readdirSync(join(dir, project.name), { withFileTypes: true })) {
      const path = join(dir, project.name, f.name);
      // Arquivo modificado antes do início da janela não tem mensagem dentro dela.
      if (f.isFile() && f.name.endsWith('.jsonl') && statSync(path).mtimeMs >= sinceMs) files.push(path);
    }
  }
  return files;
}

function sizeInWindow(line, sinceMs, untilMs) {
  let entry;
  try { entry = JSON.parse(line); } catch { return undefined; }
  const usage = entry?.type === 'assistant' ? entry.message?.usage : undefined;
  const at = Date.parse(entry?.timestamp ?? '');
  if (!usage || Number.isNaN(at) || at < sinceMs || at >= untilMs) return undefined;
  const size = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  // Sem os dois ids não há como reconhecer cópia: conta a resposta em vez de fundi-la com outras.
  const key = entry.message?.id && entry.requestId ? `${entry.message.id}|${entry.requestId}` : undefined;
  // O Claude Code às vezes grava a mesma resposta antes com uso zero e depois com o real: a de uso
  // zero é ignorada sem marcar a chave, senão a real some (70 respostas na janela do estudo).
  return size > 0 ? { size, key } : undefined;
}

// Lê linha a linha: transcript inteiro numa string estoura o limite de ~512 MB do V8 e pesa na RAM.
export async function requestSizes(files, sinceMs, untilMs) {
  const seen = new Set();
  const sizes = [];
  for (const file of files) {
    const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
    for await (const line of lines) {
      const hit = sizeInWindow(line, sinceMs, untilMs);
      if (!hit || (hit.key && seen.has(hit.key))) continue;
      if (hit.key) seen.add(hit.key);
      sizes.push(hit.size);
    }
  }
  return sizes.sort((a, b) => a - b);
}

export function formatReport(sizes, { since, until }) {
  const window = `${new Date(since).toISOString()} .. ${new Date(until).toISOString()}`;
  if (sizes.length === 0) throw new Error(`nenhuma requisição na janela ${window}`);
  const rows = [10, 25, 50, 75, 90].map(q => `p${q} ${sizes[Math.floor((sizes.length * q) / 100)]}`);
  return [`janela: ${window}`, `requisições: ${sizes.length}`, ...rows].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const window = parseWindow(process.argv.slice(2));
  const sizes = await requestSizes(topLevelTranscripts(window.dir, window.since), window.since, window.until);
  console.log(formatReport(sizes, window));
}
