# Os +30% de ter o polyagent instalado sem delegar (2026-12-14)

Issue #112. Pergunta: o aumento de **30,1%** no custo do host medido no
[piloto controlado](2026-11-15-piloto-controlado.md), braço "contexto enxuto + Polyagent
disponível", vem do custo fixo (schemas, instruções) ou de trabalho dobrado (o host chama
`explore`/`read_slice` e depois lê nativamente do mesmo jeito)?

## Resultado

- **Era custo fixo, não trabalho dobrado.** Nas oito tentativas do braço com o polyagent o host
  não chamou nenhuma tool do polyagent (`bridgeLog` vazio, só `Bash` em `toolNames`). Cerca de 90%
  do aumento é a superfície do polyagent relida a cada requisição e escrita no cache; ~9% são duas
  chamadas `Bash` a mais em 2 das 8 tentativas (ruído com n=2); ~1% é saída.
- **Esse custo fixo já caiu pela metade.** Em 2026-11-15 o polyagent somava **~8,4 mil tokens por
  requisição**; medido hoje, **4.156 tokens** no perfil `full` e **2.881** no `minimal`.
- **Os 30% eram inflados pelo contexto minúsculo do piloto** (~21 mil tokens por requisição). Nas
  sessões reais do dono (mediana de **251 mil tokens por requisição** nos últimos 7 dias), os 4.156
  tokens são **~1,7%** por requisição; no perfil `minimal`, ~1,1%.
- **O `doctor` subestima o custo fixo em tokens.** Ele divide caracteres por 4; a medição dá
  ~2,4 caracteres por token na superfície do polyagent (schemas JSON tokenizam mais denso).

Decisão: não cortar mais a superfície agora. O ganho máximo restante é da ordem de 1,7% do custo
do host numa sessão típica. A correção do `doctor` está na issue #129.

## Divisão dos +30% do piloto

Dados: [`bench/2026-11-15-quota-results.jsonl`](bench/2026-11-15-quota-results.jsonl), braços
`lean` e `bridge`, 4 tarefas × 2 repetições, host Sonnet 5.5. O custo por categoria usa os preços
que reproduzem o `total_cost_usd` do CLI com erro zero nas 32 tentativas (ajuste por mínimos
quadrados): entrada US$ 2/M, saída US$ 10/M, escrita de cache US$ 4/M, leitura de cache US$ 0,10/M
(equivalente de API, não cota).

| Componente | Δ tokens (`bridge` − `lean`) | Δ US$ | Parte do aumento |
|---|---:|---:|---:|
| Leitura de cache: superfície relida em cada requisição (~8.433 × 34 requisições) | ~286.700 | ~0,0287 | ~62% |
| Leitura de cache: 2 requisições a mais (2 `Bash` extras) | ~44.100 | ~0,0044 | ~9% |
| Escrita de cache | 3.234 | 0,0129 | 28% |
| Saída | 33 | 0,0003 | 1% |
| Entrada não cacheada | 4 | 0,0000 | 0% |
| **Total** | | **0,0464** | **+30,1%** |

Requisições contadas como `toolNames + 1` por tentativa (32 no `lean`, 34 no `bridge`). Leitura de
cache por requisição: `lean` 21.329 em média (20.856–22.413), `bridge` 29.762 (29.425–30.351).

Controle de "ter qualquer MCP": no [experimento focado](bench/2026-11-15-quota-focused-results.jsonl)
o braço `slim` (um único tool com schema mínimo e uma frase de instrução) leu 21.581 tokens por
requisição contra 21.703 do `lean`. Ter um servidor MCP em si não custa nada mensurável; o custo é
o tamanho da superfície. O braço `coarse` (polyagent completo) leu 30.027.

## Antes e depois da superfície

Medido em 2026-12-14 com `dist/` do commit `637f39b`. Mesmo isolamento do piloto, pasta vazia,
host `claude-sonnet-5-5` effort low, prompt `Responda apenas: ok`, `--max-turns 1`, 2 repetições.
[Dados brutos](bench/2026-12-14-custo-fixo-por-requisicao.jsonl).

```bash
CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 claude -p 'Responda apenas: ok' \
  --output-format json --setting-sources project --strict-mcp-config --mcp-config <cfg.json> \
  --model claude-sonnet-5-5 --effort low --disable-slash-commands --max-turns 1
# cfg.json: {"mcpServers":{}} ou polyagent com POLYAGENT_PROFILE=full|minimal,
# POLYAGENT_CLAUDE_MD=off, POLYAGENT_SKILL=off e POLYAGENT_JEV_*=0
```

| Configuração | Tokens de entrada por requisição | Acréscimo do polyagent |
|---|---:|---:|
| Sem MCP | 39.239 | — |
| Polyagent `full` | 43.395 | **+4.156** |
| Polyagent `minimal` | 42.120 | +2.881 |
| Piloto, 2026-11-15 (`full` da época) | — | ~+8.433 |

As duas repetições deram o mesmo total por configuração. Custo da medição: US$ 0,55 equivalente
de API na conta Claude.

O que entra nos 4.156: descrições e schemas das seis tools sempre carregadas (8.694 caracteres
pelo `npm run doctor`) e as instruções do servidor (1.353). Ficam de fora o texto do hook no
`SessionStart` (614 caracteres, o hook não roda neste isolamento) e a listagem da skill servida
pelo MCP (517, `claude -p` não carrega skills MCP). Razão medida: 10.047 caracteres → 4.156
tokens, **~2,4 caracteres por token**. O `doctor` estima 4, ou seja, ~2.500 tokens para a mesma
parte: subestima em ~1,65×.

## Peso nas sessões reais

Tamanho de contexto por requisição nas transcrições de `~/.claude/projects` modificadas nos últimos
7 dias (179.463 respostas do assistente, todos os projetos, deduplicadas por id de mensagem; soma de
entrada + escrita + leitura de cache):

| Percentil | Tokens por requisição | `full` (+4.156) | `minimal` (+2.881) |
|---|---:|---:|---:|
| p10 | 156.389 | 2,7% | 1,8% |
| p50 | 251.356 | 1,7% | 1,1% |
| p90 | 458.758 | 0,9% | 0,6% |

Esse acréscimo é cobrado quase todo como leitura de cache, como o resto do contexto, então a
proporção vale também para o custo. Projeção, não medida: refazendo o piloto com a superfície de
hoje, o braço com polyagent ficaria em torno de +15% (30,1% × 4.156 / 8.433), ainda por causa do
contexto pequeno do piloto.

## O que esta nota não mede

- **Trabalho dobrado em uso real.** No piloto o host nem chamou o polyagent. Em sessões reais o host
  pode chamar `explore` e reler o mesmo arquivo; isso não aparece aqui. Ver
  [ferramentas de leitura](2026-11-16-ferramentas-de-leitura.md).
- **Cota real.** Tudo é equivalente de API; a conversão para cota está em
  [calibração de cota](2026-11-21-calibracao-cota.md).
- **Host Opus.** Medido com Sonnet 5.5; a contagem de tokens da superfície deve ser a mesma na
  família, o preço não.

## Descartado

- **Cortar mais a superfície agora** (encurtar `delegate`, que é a maior: 2.044 caracteres de
  schema): o teto do ganho é ~1,7% por requisição numa sessão típica, e as descrições carregam o
  roteamento que motivou o `alwaysLoad` (adoção).
- **Trocar o perfil padrão para `minimal`**: tira ~0,5 ponto percentual por requisição, mas
  `web_lookup`, `fan_out` e `rate` voltam a ser carregadas sob demanda, o que já derrubou a adoção
  do `fan_out` antes. Fica como escolha do usuário via `POLYAGENT_PROFILE`.

## Reavaliar

- Se a mediana de contexto por requisição das sessões cair abaixo de ~80 mil tokens (o acréscimo
  passaria de 5%).
- Se a superfície crescer: rodar de novo o comando acima e comparar com 4.156.
- Se uma medição de uso real mostrar trabalho dobrado (chamada do polyagent seguida de leitura
  nativa do mesmo alvo), ele entra como segunda parcela do custo de ter o polyagent instalado.
