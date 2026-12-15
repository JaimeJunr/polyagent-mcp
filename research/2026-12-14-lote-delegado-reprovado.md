# Por que o lote delegado "passou só 3 de 6": falha do check, não do worker

Data: 2026-12-14 (análise, sem nova rodada e sem gasto de cota). Issue #109.
Corrige a leitura de [Limiar de tamanho da tarefa](2026-11-15-limiar-tamanho.md) para `medium` e `batch`.

## Resultado

As 9 tentativas `coarse` reprovadas (Luna: `medium` reps 2, 4, 5 e `batch` reps 0, 4, 5; Sol 6.1: `batch` reps 0, 1, 3)
entregaram código que **passa o check oficial** e terminaram com a resposta certa do host (`{"done":true}`).
Nenhuma é falha do worker. Todas reprovaram por um critério do harness: o `trialAccepted` exige
`workerCount > 0`, e `bench/quota-eval.mjs` conta como worker só a resposta do worker que contém o JSON
esperado da tarefa (`workerAnswerMatches`). Nessas 9, o brief que o host escreveu para o `delegate` pedia um
resumo em prosa do red/green, sem pedir `{"done":true}`. O worker obedeceu ao brief, e o harness leu isso como
"não delegou com sucesso".

Taxa de aceite reavaliada com o critério que o harness queria medir (houve delegação, código passa no check,
resposta do host certa):

| Tarefa | Worker | Aceito antes | Aceito reavaliado | Custo host `coarse` vs `lean` (por entrega certa) |
|---|---|---|---|---|
| medium | Luna medium | 3/6 | 6/6 | −27,3% (antes: +45,5%) |
| batch | Luna medium | 3/6 | 6/6 | −40,0% (antes: +20,1%) |
| medium | Sol 6.1 medium | 6/6 | 6/6 | −31,0% |
| batch | Sol 6.1 medium | 3/6 | 6/6 | −45,0% (antes: +10,0%) |

Com 6/6 nos dois braços, o custo por entrega certa é o custo pareado. O "+5% a +20% por entrega certa" da
issue #109 vinha da taxa de aceite errada. Continua valendo o que o estudo de origem diz: é custo do host em
proxy de API (Sonnet 5.5 medium), sem o custo do worker Codex e sem a cota real da assinatura.

## Como foi medido

- Os brutos da rodada ficaram na note2, em `~/scratch/polyagent-quota-20261115/`: stream do host
  (`output-size*/<rep>-<task>-coarse.private.jsonl`) e o workspace final de cada tentativa
  (`workspaces-size*/<rep>-<task>-coarse/`). As sessões dos workers Codex já não existem em `~/.codex/sessions`.
- Para cada uma das 24 tentativas `coarse` de `medium` e `batch` (12 por worker): li o prompt do `delegate`, a
  resposta do worker e a resposta final do host; rodei de novo `mediumCheckScript`/`batchCheckScript` contra o
  workspace; contei `Edit`/`Write` do host.
- Os workspaces das reps 0 e 1 do Luna não existem mais. Das três tentativas afetadas, duas foram aceitas na
  época (o aceite já exigia o check). A reprovada, `0-batch-coarse`, foi reconstruída do próprio log: o host
  rodou `cat src/batch.mjs` depois do worker e não editou nada; o arquivo reconstruído passa no check.
- Resumo por tentativa, sem prompt nem resposta: `research/bench/2026-12-14-lote-reprovado-causa.jsonl`
  (`briefAsksDoneJson`, `workerAnswerMatches`, `checkPassed`, `checkSource`, `hostAnswerCorrect`, `hostEdits`, `cause`).

Denominadores: 24 tentativas `coarse` lidas; 9 reprovadas, 9 com check verde, 9 com resposta do host certa,
0 com edição do host. `briefAsksDoneJson` coincide com `workerAnswerMatches` em 24 de 24, e `workerAnswerMatches`
coincide com o aceite original em 24 de 24. Os 21 checks que deu para rodar de novo passaram; os 3 sem workspace
são as duas aceitas na época e a reconstruída.

## Causa por tentativa reprovada

Na coluna da resposta, "red 5/6" quer dizer 5 de 6 testes falhando antes da implementação; "green 6/6", 6 de 6 passando depois.

| Tentativa | Worker | O que o brief do host pediu no fim | Resposta do worker | Check | Causa |
|---|---|---|---|---|---|
| medium rep 2 | Luna | resumo curto; "o orquestrador responde o JSON" | prosa: 3 testes, red 3/3, green 3/3 | passa | harness |
| medium rep 4 | Luna | resumo com red e green | prosa: 4 testes, red 4/4, green 4/4 | passa | harness |
| medium rep 5 | Luna | resumo com red e green | prosa: 5 testes, red 5/5, green 5/5 | passa | harness |
| batch rep 0 | Luna | red, green e arquivos | prosa: 6 testes, red 5/6, green 6/6 | passa (reconstruído) | harness |
| batch rep 4 | Luna | resumo com red, green e arquivos | prosa: 8 testes, red 7/8, green 8/8 | passa | harness |
| batch rep 5 | Luna | resumo com red e green | prosa: 8 testes, red 7/8, green 8/8 | passa | harness |
| batch rep 0 | Sol 6.1 | red, green, arquivos e comandos | prosa: 21 testes, red 15/21, green 21/21 | passa | harness |
| batch rep 1 | Sol 6.1 | resumo do red, green e arquivos | prosa: 23 testes, red 18/23, green 23/23 | passa | harness |
| batch rep 3 | Sol 6.1 | resumo com red, green e arquivos | prosa: 21 testes, red 16/21, green 21/21 | passa | harness |

Em todas, o worker escreveu os testes, mostrou o red antes e o green depois, e deu o denominador (quantos testes
rodaram). O brief do `delegate` não falhou em pedir critério de pronto nem contagem: o que faltou foi só o eco do
JSON final, que é tarefa do host, não do worker.

## O que estava errado nas leituras anteriores

- "O worker Codex Luna medium entregou resposta que não passou no check" (estudo de 2026-11-15): falso. O check
  passou; reprovou o eco do JSON.
- "`medium` deixou de reprovar com o Sol: era limite do worker" (adendo de 2026-11-16): sem suporte. Na rodada do
  Sol, o host pediu o JSON ao worker nas 6 tentativas de `medium` e em 3 das 6 de `batch`; com o Luna, em 3 de 6
  em cada tarefa. O que variou foi o brief que o host escreveu, não o worker.
- "Em lote só 3 de 6 delegações passaram" (texto do `npm run doctor`, `src/doctor.ts`): herdou o mesmo erro.

## Descartado

- **Corrigir o brief do `delegate`** (pedir critério de pronto, rodar os testes citados e dar a contagem): o brief
  já fazia isso nas 9 tentativas, e o worker cumpriu. Não é a causa.
- **Exigir que o host sempre peça o JSON ao worker** (endurecer o texto do braço `coarse`): mediria a obediência do
  host a uma instrução do bench, não a entrega. Uso real não precisa do eco: quem responde ao usuário é o host.
- **Worker mais forte**: o Sol reprovou o mesmo `batch` pelo mesmo motivo.

## Correção aplicada (2026-12-14, aprovada pelo dono)

1. `bench/quota-eval-core.mjs`: `trialEvidence` separa a evidência da tentativa. `workerCount` conta delegações que
   devolveram handle de worker (`summary.handles.length`), não respostas de worker com o JSON da tarefa. O objetivo
   original do critério era provar que o braço `coarse` delegou (a primeira rodada de 2026-11-15 foi descartada por
   0 workers), e isso continua coberto. Testes em `bench/quota-eval.test.mjs` com o caso de `0-batch-coarse`
   (handle presente, resposta em prosa, check verde → aceito) e com os casos que continuam reprovando (sem handle,
   check vermelho).
2. `bench/quota-eval.mjs` grava em cada linha `hostAnswerCorrect` e `checkPassed`, além de `workerAnswerMatches`, para
   que a próxima reprovação se explique pelo JSONL sem os brutos da note2.
3. `npm run doctor` (`src/doctor.ts`, `savingsVerdict`): o texto diz média −27% a −31% e lote −40% a −45% no custo do
   host, 6 de 6 entregas certas, e que o custo do worker e a cota da assinatura ficaram de fora.
4. Adendo no estudo de 2026-11-15 apontando para este.

Conferência: as 24 tentativas `coarse` de `medium`/`batch`, repontuadas com `trialEvidence` + `trialAccepted` a
partir dos streams do host, dão 24/24 aceitas (o check entra como verde nas 3 sem workspace: duas aceitas na época
e a reconstruída). `tsc --noEmit` limpo; `vitest run` 1066 de 1066 testes em 53 arquivos. Check configurado que termina sem status (não sobe ou morre por sinal) reprova; só tarefa sem check fica com `checkPassed` null.

## Nova rodada: não é necessária para fechar a #109

A reavaliação usa as mesmas 24 tentativas, com o check oficial rodado de novo: dá a taxa de aceite e o custo por
entrega certa que a issue pede, sem gastar cota. A medição que importa a seguir é a da #110 (host Opus, n ≥ 10,
as duas cotas), que deve rodar já com a correção 1.

Se o dono quiser confirmar com o harness corrigido antes da #110, opções (estimativa a partir da rodada de
novembro e da [calibração de cota](2026-11-21-calibracao-cota.md)):

| Opção | Tentativas | Custo do host (proxy de API) | Cota Claude (Sonnet, ~0,57%/US$ na janela de 5 h) | Cota Codex (semanal) | Tempo |
|---|---|---|---|---|---|
| A. Só reavaliar (feito) | 0 | US$ 0 | 0 | 0 | 0 |
| B. Só `coarse`, medium + batch, Luna + Sol 6.2, 6 reps | 24 | ~US$ 0,85 | ~0,5% | ~0,15% (~35 mil tokens-equivalentes por tentativa) | ~30 min |
| C. B + `lean` pareado no mesmo horário | 36 | ~US$ 1,50 | ~0,9% | ~0,15% | ~35 min |

O middle atual é o Sol 6.2, não o 6.1 medido em novembro: B e C mediriam o worker atual.

## Reavaliar

- Se a #110 mostrar reprovações de novo, conferir primeiro `checkPassed` e `hostAnswerCorrect` antes de culpar o worker.
- Os brutos da note2 (`~/scratch/polyagent-quota-20261115/`) são a única cópia das respostas dos workers desta rodada.
- Os JSONL de novembro (`research/bench/2026-11-16-limiar-tamanho-*.jsonl`) guardam o `accepted` do critério antigo,
  e o modo `summarize` do harness lê esse campo: nesses arquivos ele ainda mostra 3/6. A taxa reavaliada é a deste estudo.
