import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWindow, requestSizes, formatReport, topLevelTranscripts } from './contexto-por-requisicao.mjs';

const T0 = Date.parse('2026-12-08T00:00:00Z');
const T1 = Date.parse('2026-12-09T00:00:00Z');

function reply({ id, requestId, at, cacheRead = 0, cacheWrite = 0, input = 0 }) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: new Date(at).toISOString(),
    requestId,
    message: { id, usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead } },
  });
}

function writeTranscript(dir, name, lines) {
  const path = join(dir, name);
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

test('resposta copiada para outro arquivo (sessão retomada) conta uma vez; fora da janela não conta', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-req-'));
  const inside = reply({ id: 'm1', requestId: 'r1', at: T0 + 1000, cacheRead: 100, input: 5 });
  const a = writeTranscript(dir, 'a.jsonl', [inside, reply({ id: 'm2', requestId: 'r2', at: T0 + 2000, cacheWrite: 50 })]);
  const b = writeTranscript(dir, 'b.jsonl', [
    inside,
    reply({ id: 'm3', requestId: 'r3', at: T1, cacheRead: 999 }),
    reply({ id: 'm4', requestId: 'r4', at: T0 - 1, cacheRead: 999 }),
    'linha que não é JSON',
  ]);
  assert.deepEqual(await requestSizes([a, b], T0, T1), [50, 105]);
});

test('respostas sem requestId não se fundem numa só', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-req-'));
  const f = writeTranscript(dir, 'a.jsonl', [
    reply({ id: undefined, requestId: undefined, at: T0 + 1, cacheRead: 10 }),
    reply({ id: undefined, requestId: undefined, at: T0 + 2, cacheRead: 20 }),
    reply({ id: 'm1', requestId: undefined, at: T0 + 3, cacheRead: 30 }),
  ]);
  assert.deepEqual(await requestSizes([f], T0, T1), [10, 20, 30]);
});

test('janela invertida ou vazia é recusada com os valores recebidos', () => {
  assert.throws(
    () => parseWindow(['--desde', '2026-12-15T02:15Z', '--ate', '2026-12-08T02:15Z']),
    /2026-12-15T02:15Z.*2026-12-08T02:15Z/,
  );
  assert.throws(() => parseWindow(['--desde', 'ontem']), /ontem/);
  const w = parseWindow(['--desde', '2026-12-08T00:00Z', '--ate', '2026-12-09T00:00Z', '--dir', '/x']);
  assert.deepEqual(w, { since: T0, until: T1, dir: '/x' });
});

test('relatório sem requisições falha em vez de imprimir undefined', () => {
  assert.throws(() => formatReport([], { since: T0, until: T1 }), /nenhuma requisição.*2026-12-08/);
  const out = formatReport([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], { since: T0, until: T1 });
  assert.match(out, /requisições: 10/);
  assert.match(out, /p10 20\b/);
  assert.match(out, /p50 60\b/);
  assert.match(out, /p90 100\b/);
});

test('só transcripts de nível superior modificados desde o início da janela', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-req-'));
  const project = join(dir, 'proj');
  mkdirSync(join(project, 'sessao', 'subagents'), { recursive: true });
  writeFileSync(join(project, 'top.jsonl'), '');
  writeFileSync(join(project, 'sessao', 'subagents', 'sub.jsonl'), '');
  writeFileSync(join(project, 'notas.txt'), '');
  assert.deepEqual(topLevelTranscripts(dir, 0), [join(project, 'top.jsonl')]);
  assert.deepEqual(topLevelTranscripts(dir, Date.now() + 60_000), []);
});

test('resposta gravada antes com uso zero e depois com o uso real conta uma vez, com o real', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-req-'));
  const f = writeTranscript(dir, 'a.jsonl', [
    reply({ id: 'm1', requestId: 'r1', at: T0 + 1 }),
    reply({ id: 'm1', requestId: 'r1', at: T0 + 2, cacheRead: 400, input: 2 }),
    reply({ id: 'm1', requestId: 'r1', at: T0 + 3, cacheRead: 400, input: 2 }),
  ]);
  assert.deepEqual(await requestSizes([f], T0, T1), [402]);
});
