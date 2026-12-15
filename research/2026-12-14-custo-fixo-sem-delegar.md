# Os +30% de ter o polyagent instalado sem delegar (2026-12-14)

Issue #112. Pergunta: o aumento de **30,1%** no custo do host medido no
[piloto controlado](2026-11-15-piloto-controlado.md), braço "contexto enxuto + Polyagent
disponível", vem do custo fixo (schemas, instruções) ou de trabalho dobrado (o host chama
`explore`/`read_slice` e depois lê nativamente do mesmo jeito)?

## Resultado

- **Era custo fixo, não trabalho dobrado.** Nas oito tentativas do braço com o polyagent o host
  não chamou nenhuma tool do polyagent (`bridgeLog` vazio, só `Bash` em `toolNames`). **~62%** do
  aumento é a superfície do polyagent relida a cada requisição; ~9% são duas chamadas `Bash` a mais
  em 2 das 8 tentativas; ~28% é escrita de cache **sem causa demonstrada** (provável ruído, ver
  abaixo); ~1% é saída. Nenhuma parte veio de chamar o polyagent.
- **Esse custo fixo já caiu pela metade.** Em 2026-11-15 o polyagent somava **~8,4 mil tokens por
  requisição**; medido hoje, **4.156 tokens** no perfil `full` e **2.881** no `minimal`.
- **Os 30% eram inflados pelo contexto minúsculo do piloto** (~21 mil tokens por requisição). Nas
  sessões reais do dono (mediana de **267 mil tokens por requisição** nos últimos 7 dias), os 4.156
  tokens são **~1,6%** por requisição; no perfil `minimal`, ~1,1%.
- **O `doctor` subestima o custo fixo em tokens.** Ele divide caracteres por 4 e dá ~2.500 tokens
  onde a medição dá 4.156 (~1,65×). Comparando `full` com `minimal`: ~2,5 caracteres por token
  na superfície (schemas JSON tokenizam mais denso) mais ~190 tokens que não crescem com ela.

Decisão: não cortar mais a superfície agora. O ganho máximo restante é da ordem de 1,6% do custo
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
| Escrita de cache (causa não demonstrada) | 3.234 | 0,0129 | 28% |
| Saída | 33 | 0,0003 | 1% |
| Entrada não cacheada | 4 | 0,0000 | 0% |
| **Total** | | **0,0464** | **+30,1%** |

Requisições contadas como `toolNames + 1` por tentativa (32 no `lean`, 34 no `bridge`): o JSONL não
guarda o número de turnos, então isso supõe uma requisição por chamada de tool. A suposição é
coerente com os dados: a leitura de cache por requisição fica numa faixa estreita, `lean` 21.329 em
média (20.856–22.413) e `bridge` 29.762 (29.425–30.351); uma tentativa com chamadas em paralelo
sairia da faixa. Se houve paralelismo, os ~8.433 por requisição são um piso e a divisão 62/9 muda
pouco, porque a soma das duas linhas é a diferença medida de leitura de cache.

A escrita de cache não é a superfície sendo gravada: nenhuma tentativa escreveu algo perto dos
~8,4 mil tokens dela (`bridge` escreveu 528–3.458 por tentativa, `lean` 294–2.866), ou seja, a
superfície já estava no cache das rodadas anteriores. A diferença de 3.234 tokens nas oito tentativas
varia de sinal entre pares (em `noisy` rep 1, `lean` escreveu 2.866 e `bridge` 1.796) e fica como
ruído não explicado.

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

O que o `doctor` conta nesses 4.156: descrições e schemas das seis tools sempre carregadas (8.694
caracteres) e as instruções do servidor (1.353), 10.047 no total. Ficam de fora o texto do hook no
`SessionStart` (614 caracteres, o hook não roda neste isolamento) e a listagem da skill servida
pelo MCP (517, `claude -p` não carrega skills MCP). O `doctor` estima 4 caracteres por token, ou
seja, ~2.500 tokens para essa parte, contra 4.156 medidos: **~1,65× abaixo**.

Os 4.156 não são só esses caracteres: com tools adiadas (`read_slice`, `follow_up`…) o Claude Code
acrescenta o próprio mecanismo de busca de tools e a lista das adiadas, que o `doctor` não conta.
Ajuste de dois pontos, `full` (10.047 caracteres, +4.156) contra `minimal` (6.817, +2.881):
**~2,5 caracteres por token** e **~190 tokens** que não variam com a superfície. É aproximado:
no `minimal` três tools a mais entram na lista de adiadas, o que puxa a razão um pouco para cima.

## Peso nas sessões reais

Tamanho de contexto por requisição nas transcrições de nível superior de `~/.claude/projects`
(todos os projetos, sem subagentes): respostas do assistente com `timestamp` de 2026-12-08T02:15Z a
2026-12-15T02:15Z, deduplicadas por (id da mensagem, `requestId`) entre todos os arquivos, para que
sessão retomada ou bifurcada não conte o histórico copiado duas vezes. 10.869 requisições; soma de
entrada + escrita + leitura de cache. Reproduzir com o [script de agregação](../bench/contexto-por-requisicao.mjs):

```bash
node bench/contexto-por-requisicao.mjs --desde 2026-12-08T02:15Z --ate 2026-12-15T02:15Z
```

As transcrições são locais e não vão para o repositório; o script roda em qualquer máquina com
Claude Code e mede a janela que se pedir.

| Percentil | Tokens por requisição | `full` (+4.156) | `minimal` (+2.881) |
|---|---:|---:|---:|
| p10 | 177.791 | 2,3% | 1,6% |
| p50 | 267.475 | 1,6% | 1,1% |
| p90 | 367.689 | 1,1% | 0,8% |

Uma primeira passada filtrava por data de modificação do arquivo e deduplicava só dentro de cada
arquivo: contou 179.463 requisições e mediana de 251 mil. Foi descartada; os números acima a
substituem. Duas passadas seguintes (Python sem limite superior na janela, 10.854; a primeira versão
do script, 10.799) marcavam a resposta como vista antes de olhar o uso. O Claude Code às vezes grava a
mesma resposta primeiro com uso zero e depois com o real, e essas 70 respostas sumiam. Os
percentuais da tabela não mudaram com a correção.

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
- **Host Opus.** Medido só com Sonnet 5.5. Que a superfície tenha a mesma contagem de tokens no
  Opus 5.5 é **hipótese não testada**; as sessões reais da tabela misturam Opus, Sonnet e Haiku.
  Para testar, rodar o comando acima com `--model claude-opus-5-5`.

## Descartado

- **Cortar mais a superfície agora** (encurtar `delegate`, que é a maior: 2.044 caracteres de
  schema): o teto do ganho é ~1,6% por requisição numa sessão típica, e as descrições carregam o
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
