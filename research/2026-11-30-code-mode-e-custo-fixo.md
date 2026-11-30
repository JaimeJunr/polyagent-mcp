# Code Mode da Cloudflare e o custo fixo do polyagent (2026-11-30)

## Resultado

O Code Mode resolve outro problema: uma API com milhares de endpoints. O polyagent tem 11 tools,
6 sempre carregadas. Trocar a superfície por `search` + `execute` não é o caminho para o custo fixo.
O que dá para copiar é o princípio: **o modelo só vê o mínimo; o detalhe fica fora do contexto até
ser pedido.** Medido hoje, o custo fixo de 19.300 caracteres tem pelo menos ~5,5 mil de repetição e
de documentação rara, que podem sair sem tirar nenhuma tool.

Meta proposta: custo fixo no perfil `full` ≤ 12.000 caracteres (−38%), travado por um teste de
teto que só desce (catraca), sem piorar a adoção medida por `bench/adoption-eval.mjs`.

## Fonte

[Code Mode: give agents an entire API in 1,000 tokens](https://blog.cloudflare.com/code-mode-mcp/),
Matt Carey, Cloudflare, publicado 2026-02-20 (modificado 2026-07-15). Lido em 2026-11-30.

- A API da Cloudflare tem mais de 2.500 endpoints; como tools MCP comuns, custariam 1,17 milhão de
  tokens (o corpo do texto; o metadado da página diz "mais de 2 milhões").
- O servidor expõe só duas tools, `search` e `execute`, cada uma com um argumento `code` (função
  JavaScript). `search` filtra a especificação OpenAPI dentro do sandbox; a spec nunca entra no
  contexto. `execute` chama a API por um cliente autenticado, encadeando chamadas numa execução.
- O código roda num isolate V8 (Dynamic Worker) sem sistema de arquivos nem variáveis de ambiente.
- Resultado declarado: ~1.000 tokens fixos (medido com tiktoken), −99,9%.
- Limite declarado pelo próprio texto: resolve o custo de **uma** API; vários servidores MCP trazem
  a pressão de volta. A busca dinâmica de tools do Claude Code é citada como alternativa que ainda
  gasta tokens por tool encontrada.

## Medido no polyagent (2026-11-30)

Servidor real (`dist/index.js`) subido por stdio com `POLYAGENT_CLAUDE_MD=off` e
`POLYAGENT_SKILL=off`, `listTools()` + `getInstructions()` + `sessionStartContext()` do hook.
`npm run doctor` deu o mesmo total do estudo de 2026-11-20: 19.300 caracteres (~4,8 mil tokens a
4 caracteres por token, estimativa).

Por tool sempre carregada, descrição vs `inputSchema` (JSON):

| Tool | Descrição | Schema |
|---|---|---|
| delegate | 1.595 | 3.722 |
| explore | 656 | 1.479 |
| fan_out | 977 | 1.121 |
| run_filtered | 501 | 1.045 |
| web_lookup | 318 | 885 |
| rate | 311 | 523 |

O schema pesa mais que a descrição: 8.775 contra 4.358 caracteres. Dentro dele:

- Parâmetro `engine` repetido em 4 tools: 1.392 caracteres de descrição.
- `deny` (785) e `agent` (663) no `delegate`: usados raramente, documentados por inteiro sempre.
- `model`, `effort`, `cwd` (o objeto `routing`) repetidos em 5 tools: 1.145 caracteres somados.
- `level` do `delegate`: 576.

Repetição de texto entre instruções, hook e as 6 tools:

- O bloco de níveis ("low=GPT-6 Luna max (codex), middle=…, AA index v5: …, Low/middle cover most
  work. High is expensive…", ~350 caracteres) aparece **5 vezes**: instruções do servidor,
  descrição do `delegate`, parâmetro `level`, descrição do `fan_out` e o hook.
- Metade das palavras distintas do hook (77 de 154) já está nas instruções do servidor, que o
  Claude Code carrega na mesma sessão.

## Propostas, por ganho estimado

| # | Mudança | Ganho estimado (caracteres) | Risco |
|---|---|---|---|
| 1 | Dizer o bloco de níveis uma vez (no parâmetro `level`), referência curta nos outros lugares | ~1.400 | baixo |
| 2 | Hook do `SessionStart` só com o que não está nas instruções do servidor | ~1.500–2.500 | médio: o hook existe porque o preload antes da 1ª chamada mudou adoção |
| 3 | `engine`, `deny`, `agent` com uma linha cada; o detalhe vai para a skill `polyagent`, carregada sob demanda | ~2.300 | médio: parâmetro mal entendido vira chamada errada |
| 4 | `model`/`effort`/`cwd` com descrição mínima (o nome já diz) | ~700 | baixo |
| 5 | Perfil `minimal` como padrão | 4.519 | alto: `fan_out` nunca era chamada enquanto ficou deferida |

1 a 4 somam ~5,9 mil a 6,9 mil caracteres, o bastante para a meta de ≤ 12.000 sem tirar nenhuma
tool do carregamento. Os números são estimativa por contagem de texto; o ganho real se confirma
rodando `npm run doctor` depois da mudança.

## Descartado

- **`search` + `execute` no lugar das tools.** Com 11 tools, o ganho do Code Mode some: a própria
  descrição da API que o modelo teria de programar custaria perto do que as 6 tools custam, e o
  Claude Code já faz a descoberta das 5 tools deferidas (só o nome entra até a chamada).
- **Code Mode para orquestrar workers** (o host escreve um script que chama `delegate`/`explore` e
  devolve só o resumo). Ataca o custo de saída e de ida e volta, não o fixo. O `fan_out` e a tool
  `Workflow` do Claude Code já cobrem parte disso. Fica como hipótese, sem medição.

## Como saber se piorou

Encolher descrição pode derrubar a adoção, como já aconteceu com tools deferidas. Toda mudança
de 1 a 4 roda `node bench/adoption-eval.mjs <label>` antes e depois (gasta uso real do Claude; rodar
de propósito, com o mesmo conjunto de prompts).

## Skills servidas pelo MCP (lido em 2026-11-30)

[Skills over MCP, Tasks and more](https://claude.com/resources/articles/skills-over-mcp-tasks-and-more)
(Anthropic, 2026-11-24): um servidor MCP pode entregar Agent Skills junto das tools (extensão
`io.modelcontextprotocol/skills`, SEP-2640; métodos `skills/list`, `skills/get`, `resources/read`).
O texto diz que descrição de tool diz o que o servidor faz, não como tratar cada caso, e que a skill
só carrega quando é usada. É o lugar certo para o detalhe que saiu do schema nesta mudança, sem
depender de `npm run install-skill`. Limites: Claude Code 2.1.331+ (aqui: 2.1.326), não funciona em
`claude -p` (o eval de adoção não mede), 400 KB por skill. Proposta na issue #119.

## Reavaliar

- Quando o Claude Code ou o MCP ganharem Code Mode do lado do cliente para todos os servidores
  (a Cloudflare anuncia isso para os MCP Server Portals, ainda não lançado em 2026-11-30): aí o
  custo dos schemas pode deixar de depender do autor do servidor.
- Quando o polyagent passar de ~20 tools, `search` + `execute` volta a fazer sentido.

## Depois (2026-11-30)

`npm run build && npm run doctor` iniciou o servidor em `dist/` no perfil `full`, com os hooks
disponíveis. As duas medições comparáveis contam a descrição e o JSON do `inputSchema` de cada
tool alwaysLoad, as instruções do servidor e o texto de `sessionStartContext()`. O doctor anterior
mostrou 19.300 caracteres porque serializava os objetos MCP inteiros. Os campos e a estrutura
adicionais somavam 774 caracteres. O doctor com a fórmula da issue #117 mediu 18.526 antes dos
cortes e 10.980 depois (−7.546 caracteres, −40,7%; inclui a lista de engines que voltou a `engine` no `delegate`, `explore` e `run_filtered` e "code review" nas instruções, depois do review, porque a skill sob demanda não vem instalada por padrão).

| Parte | Descrição antes | Schema antes | Descrição depois | Schema depois | Total antes | Total depois |
|---|---:|---:|---:|---:|---:|---:|
| delegate | 1.595 | 3.722 | 637 | 2.103 | 5.317 | 2.740 |
| explore | 656 | 1.479 | 656 | 1.048 | 2.135 | 1.704 |
| run_filtered | 501 | 1.045 | 501 | 682 | 1.546 | 1.183 |
| web_lookup | 318 | 885 | 318 | 531 | 1.203 | 849 |
| fan_out | 977 | 1.121 | 708 | 995 | 2.098 | 1.703 |
| rate | 311 | 523 | 311 | 523 | 834 | 834 |
| Subtotal alwaysLoad | 4.358 | 8.775 | 3.131 | 5.882 | 13.133 | 9.013 |
| Instruções do servidor | | | | | 2.414 | 1.353 |
| Hook SessionStart | | | | | 2.979 | 614 |
| **Total** | | | | | **18.526** | **10.980** |

O teto é 11.000 caracteres. O teste inicia o servidor do código fonte e examina as 11 tools
registradas pelo MCP. Confere as seis alwaysLoad do perfil `full` e a ocorrência única do bloco
AA em `delegate.level` nas 14 superfícies medidas (seis descrições, seis schemas, instruções e
hook). O bloco mantém os níveis gerados de `TIERS`, e a skill sob demanda recebe os detalhes de
`engine`, `deny` e `agent`. O benchmark de adoção com Claude Code não foi executado.

### Adoção, antes e depois (2026-11-30)

`node bench/adoption-eval.mjs`, 18 prompts, host `claude-opus-5-5`, uma rodada por lado, hook no modo
padrão `nudge`. O "antes" usou o `dist/` e o hook do master; o "depois", os da branch. Os dois
rodaram num worktree do master (`ADOPTION_REPO`), para os prompts de implementação não mexerem no
repo. Bruto: `research/bench/2026-11-30-adoption.jsonl` (labels `before-117` e `after-117`).

| | Antes | Depois |
|---|---:|---:|
| Acertos (tool esperada) | 4/18 (22,2%) | 4/18 (22,2%) |
| Fatia média do polyagent nas chamadas | 10,2% | 11,7% |
| Custo reportado do host | US$ 17,55 (17/18) | US$ 17,74 (17/18) |

Os mesmos 4 prompts acertaram nos dois lados (`second-opinion`, `control-simple`, `h-two-models`,
`h-docs`); nenhum prompt perdeu o acerto. A diferença de custo (+1%) está dentro da variação de uma
rodada por prompt: o corte de ~1,9 mil tokens fixos é lido do cache e some perto de ~US$ 1 por
prompt. Conclusão: encurtar os textos não derrubou a adoção. O custo ficou igual dentro da variação;
n=1 por prompt não mede a economia, só a ausência de queda.

Achado lateral: com o hook em `nudge` a adoção é baixa nos dois lados (4/18). O último eval
(2026-10-24, `edit-r1`) teve 12/18 com o hook em `redirect`. É efeito da troca de padrão de
2026-11-16, não desta mudança.

### Skill pelo MCP, implementada (2026-11-30, issue #119)

O SDK 1.x não tem a extensão de Skills; o suporte oficial está no SDK v2 (`@modelcontextprotocol/server`
2.4.0, publicado em 2026-11-22). O projeto migrou para ele (pacotes `server` e `client`, zod 4, Node 20+).
O servidor carrega `renderPolyagentSkill()` num `SkillCatalog` em memória e o anexa antes do `connect`.
No protocolo antigo (`2025-11-25`) o SDK serve a skill do mesmo jeito, só sem `ttlMs`/`cacheScope`.

Medido: `npm run doctor` deu 10.668 caracteres (antes, 10.980). A queda de 312 vem do schema gerado
pelo zod 4, não da skill; a skill não cria tool nem muda as instruções. `test/skills-mcp.test.ts` lista a
skill pelo cliente oficial e confere o SKILL.md com digest verificado, igual ao do `install-skill`.

Achado no teste ao vivo: subir pelo `StdioServerTransport` + `connect()` só serve o handshake de 2025, e o
Claude Code só pede `skills/get` em conexão `2026-07-28` ou mais nova (lido no binário 2.1.332:
"skills/get not sent: this connection is not known to use MCP protocol version 2026-07-28"). O servidor
passou a subir por `serveStdio(createPolyagentServer)`, que escolhe a era pela abertura da conexão
(`initialize` = 2025, `server/discover` = 2026). `test/skills-mcp.test.ts` pina o cliente em `2026-07-28`.

Medido ao vivo (2026-11-30): a sessão do Claude Code Desktop (Claude Code embutido 2.1.330) listou
`polyagent:polyagent`, com a nota "served by MCP server polyagent at skill://polyagent", e o corpo só
entrou no contexto quando a skill foi chamada. Funcionou numa versão abaixo da 2.1.331 citada na
documentação. A liberação também depende da flag `tengu_wiggly_crystal`, ligada nesta conta.
Um host com a skill instalada em `~/.claude/skills` e servida pelo MCP vê duas (`polyagent` e
`polyagent:polyagent`).
