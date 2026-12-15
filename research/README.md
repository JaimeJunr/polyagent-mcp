# research/ — base de pesquisa do polyagent-mcp

Tudo o que o projeto **mediu ou pesquisou** para decidir modelo, engine, esforço ou ordem de
cascata. O código aponta pra cá quando uma escolha precisa de justificativa (ex.: o comentário da
matriz `TIERS` em `src/cli.ts`). Não substitui benchmark público: junta o que é público com o que
**nós** medimos no caminho real (`runCursor` + bwrap) e com as notas dadas pelo uso (`rate`).

## Convenções

- **Um estudo por arquivo**, nome `AAAA-MM-DD-<assunto>.md` (a data é a da medição).
- Todo número carrega **fonte** (URL) ou **como foi medido** (script + comando), e a data.
- Seções que todo estudo tem: a decisão/resultado, os critérios, o que foi descartado e por quê,
  os números, e **Reavaliar** (quando e o que faria a decisão mudar).
- Estudo superado não é apagado: ganha uma linha no topo apontando pro substituto.
- Dado bruto de medição vai em `bench/` (JSONL); o estudo guarda só o resumo.

## Estudos

| Data | Estudo | Decidiu / cobre |
|---|---|---|
| 2026-12-14 | [Lote delegado "3 de 6": falha do check](2026-12-14-lote-delegado-reprovado.md) | **Corrige o limiar de tamanho:** as 9 tentativas `coarse` reprovadas (Luna medium 2,4,5 e batch 0,4,5; Sol batch 0,1,3) passam no check; o harness exigia que o worker ecoasse `{"done":true}` e o brief do host não pedia; reavaliado 6/6, custo do host por entrega certa −27% a −45%; **aplicado:** harness conta handles de worker e grava `checkPassed`/`hostAnswerCorrect`; `doctor` com os números novos; sem nova rodada |
| 2026-12-14 | [Os +30% de ter o polyagent instalado sem delegar](2026-12-14-custo-fixo-sem-delegar.md) | **Medido:** os +30,1% do piloto não vieram de chamar o polyagent (0 chamadas); ~62% é a superfície relida a cada requisição, 28% escrita de cache sem causa demonstrada; superfície caiu de ~8,4 mil para 4.156 tokens por requisição (`minimal` 2.881); nas sessões reais (mediana 267 mil tokens/requisição) pesa ~1,6%; `doctor` subestima tokens ~1,65× (~2,5 caracteres/token + ~190 fixos, não 4); sem novos cortes |
| 2026-12-14 | [Custo fixo conta a listagem da skill](2026-12-14-custo-fixo-listagem-skill.md) | Medição em processo; listagem da skill servida pelo MCP (517 caracteres, com o prefixo `polyagent:`) entra no total, 10.661 → 11.178; teto rebaseado de 11.000 para 11.600 sem aumento de custo real |
| 2026-12-14 | [GPT-6.3 Astra no nível high](2026-12-14-gpt-6-3-astra.md) | **Aplicado:** high → Astra 6.3 high (codex-cli 0.177.4 confirmado); índice de código 54 a US$ 2,15, degrau middle → high cai de 5,6× para 3,8× |
| 2026-11-30 | [Code Mode da Cloudflare e o custo fixo](2026-11-30-code-mode-e-custo-fixo.md) | `search` + `execute` descartado (11 tools, não 2.500); bloco de níveis repetido 5×, schema pesa 2× a descrição; meta ≤ 12.000 caracteres com teste-catraca, sem tirar tool do carregamento |
| 2026-11-21 | [Calibração do proxy de custo contra a cota real](2026-11-21-calibracao-cota.md) | **Medido:** Codex 5,46 M tokens-equivalentes por 1% semanal (erro 1,5%); Claude conta Team, janela de 5 h: Sonnet 0,574 %/US$ na tarefa média, 0,761 na saída longa, Opus 0,411 (erro 1%); saída pesa 1,8× o cache por dólar; conta Max do app só passiva (~0,67 %/US$) |
| 2026-11-15 | [Base externa de custo e cota (Anthropic + terceiros)](2026-11-15-base-externa-custo-cota.md) | Páginas oficiais de custo/subagentes lidas: sem custo por subagente publicado; único multiplicador oficial é agent teams ~7x (não subagente comum); overheads publicados (15k tokens de descrições, MEMORY.md 200 linhas/25KB, 32 skills, autoCompact 100k-1M); confirma que delegar só compensa em tarefa grande/autocontida |
| 2026-11-16 | [Ferramentas de leitura: explore, read_slice, run_filtered, web_lookup](2026-11-16-ferramentas-de-leitura.md) | **Economia de cota não demonstrada:** log 5.864 linhas: adoção, chars devolvidos, latência (21–49 s de mediana) e nota por tool; manter `explore` e `web_lookup`, rebaixar `read_slice`, `run_filtered` sem promover |
| 2026-11-20 | [Custo fixo de instalar o polyagent](2026-11-20-custo-fixo.md) | ~19,3 mil caracteres (~4,8 mil tokens estimados) por sessão: 13,9 mil de schemas sempre carregados, 2,4 mil de instruções, 3 mil do hook; `minimal` tiraria só ~1,1 mil tokens; o hook não vai no pacote npm |
| 2026-11-17 | [Medição de tokens do worker e do host](2026-11-17-medicao-tokens-worker.md) | **Aplicado:** `workerUsage` por chamada no log (codex `turn.completed`, claude `usage`/`total_cost_usd`), tabela "Worker tokens" no `bridge_stats`, `bench/host-cost.mjs` para host sozinho × host + worker; cota real da assinatura segue não medida |
| 2026-11-17 | [Relatório host vs worker do dia](2026-11-17-relatorio-host-vs-worker.md) | **Aplicado:** `node bench/host-cost.mjs --day` cruza transcripts do Claude Code com o log por janela de tempo, workers por engine; diz no próprio relatório que sem baseline a economia não está demonstrada |
| 2026-11-17 | [GPT-6.2 Sol e Astra](2026-11-17-gpt-6-2-sol-astra.md) | **Aplicado:** middle Sol 6.2 medium, high Astra xhigh (codex 0.169.0 obrigatório); notas e custo AA v5 gravados (Astra max 62/US$ 4,00; Sol max 57/US$ 1,01) |
| 2026-11-15 | [Limiar de tamanho da tarefa](2026-11-15-limiar-tamanho.md) | 16 trials lean×coarse em 4 tamanhos: delegar antes de explorar custa +215% em correção de uma linha, ≈0 em tarefa pequena, −25% em média e −45% em lote; piso de tamanho posto nos textos de roteamento; n=2, proxy de API |
| 2026-11-15 | [Piloto controlado: resultados e melhoria experimental](2026-11-15-piloto-controlado.md) | 32 + 12 tentativas corrigidas; delegação antecipada: −30,8% no proxy de custo Claude da implementação pequena, −47,9% no lote maior; interface menor experimental; cota real não medida |
| 2026-11-15 | [Auditoria histórica: uso efetivo e comparação por tarefa](2026-11-15-auditoria-historica.md) | 2.224 chamadas deduplicadas; cinco tarefas que passaram de nativas a delegadas tiveram +10,1% no custo reportado do host; 154 transcripts de workers Claude localizados; economia de cota continua não demonstrada |
| 2026-11-15 | [Evidência de economia de cota e protocolo de avaliação](2026-11-15-evidencia-economia-cota.md) | **Não demonstrada:** inventário das evidências existentes; separa adoção, contexto, consumo de cota e qualidade entre modelos; define comparação controlada e critérios para continuar |
| 2026-11-10 | [Muse Ember (Meta) e o gráfico contra GPT-6.1 Terra](2026-11-10-muse-ember.md) | **Descartado sem bench:** pay-per-token (US$ 0,10/0,50 por M tokens) e o Muse Code exige forma de pagamento; AA v5 Ember max 36 a US$ 0,14, abaixo do Terra no gráfico AA; id `muse-ember-1.0` não confirmado; resumo do bench Terra × Luna max de 2026-11-03 |
| 2026-11-10 | [Claude Fable 5.2 e Mythos 5.2](2026-11-10-fable-mythos-5-2.md) | Sem medição, nada aplicado: mesmo modelo, Mythos só para organizações aprovadas; AA v5 medium 56/US$ 3,80, high 62/US$ 9,08, max 65/US$ 26,54; não compensa no nível high; estudo de 2026-11-09 que não tinha sido gravado |
| 2026-10-29 | [Custo por tarefa na assinatura: Sol 6.1 contra Opus 5.5](2026-10-29-custo-assinatura-sol-opus.md) | Sem medição, nada aplicado: gráfico AA nos planos de $20 — por US$1 de API Sol custa 7,5× o Opus, por tarefa só 1,3× (Opus 5,4¢ contra Sol 6,9¢); recálculo com os planos do dono (Claude Team 5×, ChatGPT Plus): escada em cota vira 1× → 1,6× → 0,45×, o high é o titular mais barato e o Plus é o pool escasso; tabela de tarefas/mês por nível em todos os planos Claude Code e Codex (Priors, 2026-11-03) |
| 2026-10-25 | [Reserva por nível do delegate](2026-10-25-reserva-por-nivel.md) | **Aplicada:** segundo melhor em outra engine com custo próximo — low → Haiku 5.5 xhigh (41/$0,12), middle → Haiku 5.5 max (43/$0,21), high → Sol 6.1 max (52/$0,72); os três rodaram ao vivo; Kimi K3.1 Pro (55) fora porque o CLI não está instalado |
| 2026-10-24 | [Onde usar melhor os modelos de decisão](2026-10-24-usos-modelo-decisao.md) | Produtos (jev-mcp, JevAgentHarness, jev-agent-kit), a categoria além do Jev (OpenAI Decisions, Microsoft-Decision-1, Mercury, Decider, Span-01, d1) e papers (AutoMix, cascata, abstenção); **aplicado:** verificador do resultado do worker em shadow (`POLYAGENT_JEV_VERIFY`), smoke 6/6 no Elephant |
| 2026-10-24 | [Modelos de decisão gratuitos no lugar do Jev](2026-10-24-modelos-decisao-gratis.md) | Mesmo bench do Jev contra Mercury Decide, Elephant 1 e Mammoth 1 (`:free`, mesmo `/v1/systemone`): gate de `fan_out` empata (0 false skip a 0,85); shadow Jev 76% vs Elephant 96%, Mammoth 92%, Mercury 88%; **aplicada:** default virou Elephant 1 |
| 2026-10-24 | [OpenShell e o `deny` de comandos](2026-10-24-openshell-deny.md) | Não adotar o OpenShell (sem lista de comandos, container por chamada, OAuth de assinatura não confirmado, alpha); `deny` vira shim sobreposto ao binário no bwrap, medido ao vivo; lacunas: rede livre e `~/.local` inteiro montado |
| 2026-10-24 | [Custo efetivo por plano e chineses no low](2026-10-24-custo-efetivo-plano.md) | Sem medição, níveis mantidos: Luna segue o mais barato por tarefa (AA); fora do AA o DeepSeek V4.1 Flash empata no preço por token; tabela de créditos do Codex põe o Luna 20–25× abaixo do Sol; GLM é o único plano com tokens publicados (~US$0,03–0,09/1M); Kimi K3.1 Pro como candidato ao high |
| 2026-10-24 | [Skill por nome + deny em Agent/Skill](2026-10-24-handoff-skill-hook.md) | **Aplicada e medida:** handoff 0/2 → 4/4. `agent: { skill }` monta a pasta da skill RO; o host foi direto ao `delegate` com a skill; o deny único em `Agent` levou ao `delegate` com o nome do subagent |
| 2026-10-23 | [Bloquear a primeira edição não faz o host delegar](2026-10-23-edit-redirect.md) | **Negativo, não aplicado:** deny único na 1ª `Edit`/`Write` dentro do `cwd`; eval 14/18 → 12/18, implementação 3/4 → 2/4; o host repete a edição ou foge por `sed` no Bash; patch guardado em `2026-10-23-edit-redirect.patch` |
| 2026-10-23 | [Três níveis nomeados no delegate](2026-10-23-tres-niveis.md) | Decisão do dono: low=Luna max, middle=Sol 6.1 medium, high=Opus 5.5 high; quebra da entrada numérica; custos $0,07 → $0,21 → $1,82; evidência AA, ratings locais e critérios de reavaliação |
| 2026-10-22 | [Radar: inferência rápida](2026-10-22-radar-inferencia-rapida.md) | Sem medição: DeepSeek V4.1 Flash no Fireworks como rival do mercury-2 na fila rápida; Liquid RIPL/d1 como possível substituto do Jev; critérios de bench pra cada um |
| 2026-10-07 | [Claude Haiku 5.5 contra GPT-6 Luna](2026-10-07-haiku-5-5.md) | Id `claude-haiku-5-5`; alias `haiku` já resolve para ele; custo AA por effort em `src/costs.ts`; bench real 9/9, mediana 5,6 s contra 8,6 s do Luna medium; Haiku 5.5 medium vira 2º do `FAST_CANDIDATES`; Pareto do `delegate` revista e nível 3 passa a Sol 6.1 xhigh (max: 12/19 sucessos, p50 26,6 min) |
| 2026-09-30 | [Eval de adoção depois dos PRs #37/#38](2026-09-30-adoption-handoff.md) | **Aplicada e medida:** r2 10/18 → hook novo 14/18. Bloquear `grep` no Bash uma vez levou localizar código de 0/3 a 3/3; implementação 2/4 → 3/4; aviso em `Agent`/`Skill` não mudou o handoff (0/2) |
| 2026-09-30 | [GPT-6.1 Sol nos níveis 2 e 3](2026-09-30-gpt-6-1-sol.md) | Índice e custo AA por esforço; níveis 2/3 passam a medium/max; escada $0,07 → $0,21 → $0,72 → $1,82 → $5,98; id confirmado via codex-cli 0.159.2 |
| 2026-09-28 | [Família LoRA de fine-tuning](2026-09-28-familia-lora.md) | Sem medição: o que SoRA, QLoRA, DoRA, rsLoRA, LoRA+, VeRA e PiSSA mudam no remendo de baixo rank; Unsloth tem LoRA, QLoRA, rsLoRA e DoRA, não tem SoRA; bridge não muda |
| 2026-09-28 | [Laya local (Unsloth Studio) no lugar do Jev](2026-09-28-laya-local.md) | Mesmo bench do Jev contra `laya-multilingual` e `laya-typed-decisions` via `POLYAGENT_JEV_URL`; seguro no gate a 0,85 mas quase não pula, `fan_out` longo estoura a janela, shadow ruim; Jev continua |
| 2026-09-28 | [Claude Sonnet 5.5 contra a frota](2026-09-28-sonnet-5-5.md) | Índice AA e $/tarefa por esforço; fora da fronteira de Pareto, `TIERS` não muda; custo entra em `src/costs.ts`; id ainda sem teste ao vivo |
| 2026-09-24 | [Decisões com Jev: consenso em `fan_out` e shadow do `delegate`](2026-09-24-jev-decisions-bench.md) | Benchmark sintético do gate de consenso e da sugestão shadow de nível; flags seguem opt-in |
| 2026-09-24/25 | [Custo por tarefa dos modelos](2026-09-24-custo-por-tarefa.md) | $/tarefa AA, custo de código e proxy de cota; decisão de nível 4 → Opus 5.5 high e impacto na cota do host |
| 2026-09-23 | [Escada de níveis pela fronteira de Pareto](2026-09-23-tier-pareto.md) | Matriz histórica de 2026-09-23 (Luna max · Sol high · Sol max · Astra max · Opus 5.5 max); nível 4 superado pela decisão de 2026-09-24 |
| 2026-09-23 | [Bench das tools auxiliares e do fast_delegate](2026-09-23-aux-tools-bench.md) | **Aplicada:** Luna medium explícito nas auxiliares; cascata Luna medium → Haiku → mercury-2 → Grok |
| 2026-09-23 | [Como fazer o agente usar mais o polyagent](2026-09-23-tool-adoption-steering.md) | **Medido:** 3 mudanças (fan_out alwaysLoad, dica por prompt, cross-check pós-veredito). Com Opus 5.5: acertos 7 → 9 em 19 pares, 2 melhoras × 0 pioras, ainda não significativo |
| 2026-09-18 | [Dialeto de flags de cada CLI](2026-09-18-cli-dialects.md) | Como cada engine recebe prompt, modelo, esforço, autonomia e resume |
| 2026-09-18 | [Engine opencode](2026-09-18-opencode-engine.md) | Integração do `opencode run` (pay-per-token, OpenRouter) |
| 2026-09-18 | [Engine kimi](2026-09-18-kimi-engine.md) | Integração do `kimi -p` |
| 2026-09-18 | [Engine muse](2026-09-18-muse-engine.md) | Integração do `muse exec` |
| 2026-09-18 | [Engine Google (agy) — fora](2026-09-18-agy-google-cli.md) | Por que ficou de fora; código preservado em [`2026-09-18-agy-engine.patch`](2026-09-18-agy-engine.patch) (`git apply`) |
| 2026-09-14 | [Padrões de erro de cota](2026-09-14-quota-patterns.md) | Fonte dos padrões de `classifyQuotaError`, com origem e confiança por engine |

Os estudos de 2026-09-14 e 2026-09-18 vieram dos loops ralph (a pasta `.ralph/` foi removida em
2026-09-23). PRDs, progresso e logs desses loops ficaram só no histórico do git.

## bench/

Resultado bruto das medições (`npm run bench`) e exportações do resumo de notas (`bridge_stats`).
Formato de cada linha e como reproduzir: [bench/README.md](bench/README.md).
