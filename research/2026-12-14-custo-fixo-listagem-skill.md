# Custo fixo: a listagem da skill servida pelo MCP passa a contar

Data: 2026-12-14. Issues #118 e #121.

## O que mudou

Desde a #119 o servidor serve a skill `polyagent` pela extensão de Skills do MCP. Um host com a
extensão (Claude Code 2.1.331+) põe nome e descrição dela na listagem de skills de toda sessão.
O teste-catraca (`test/fixed-cost.test.ts`) e o `npm run doctor` somavam só tools alwaysLoad,
instruções do servidor e o texto do hook no `SessionStart`; a listagem ficava de fora, então uma
descrição maior passaria pelo teto sem ninguém ver.

Os dois agora leem a superfície em processo (`src/serverSurface.ts`, com `InMemoryTransport`), sem
subir processo nem passar pelo preflight do bwrap, e somam a listagem (`skillListingChars`).

## Números (perfil full, `npm run doctor`, medido em 2026-12-14)

| Parcela | Antes | Depois |
|---|---:|---:|
| Tools alwaysLoad (descrição + schema) | 8.694 | 8.694 |
| Instruções do servidor | 1.353 | 1.353 |
| Hook no início da sessão | 614 | 614 |
| Listagem da skill (`polyagent:polyagent` + descrição) | não contada | 517 |
| **Total** | **10.661** | **11.178** |

A listagem conta o nome como o host o mostra, `polyagent:polyagent` (19 caracteres), e não só o
`name` do frontmatter (9): o prefixo é o alias do servidor na config do host (`HOST_SERVER_ALIAS`,
`polyagent`, como no INSTALL.md). Quem registrar o servidor com outro alias terá alguns caracteres
de diferença.

As três primeiras parcelas são idênticas: a mudança de medição não alterou o que já era contado.
O custo real não cresceu; os 517 caracteres já existiam desde a #119 e só passaram a ser vistos.

## Decisão

O teto (`FIXED_COST_CEILING`) foi de 11.000 para 11.600: 11.000 + 517, arredondado para cima na
centena. É rebase da medição, não aumento de custo; a regra "o teto só desce" continua valendo a
partir daqui.

`install-skill` não foi alterado para pular a instalação: no momento da instalação não dá para saber
se o host tem a extensão. Ele passa a imprimir uma nota dizendo que o Claude Code 2.1.331+ já recebe
a skill como `polyagent:polyagent` e que a cópia em `~/.claude/skills` aparece em dobro.

## Reavaliar

- Se a descrição da skill for encurtada, baixar o teto junto.
- Se outro host com a extensão contar a listagem de outro jeito (por exemplo, só o nome), revisar a
  fórmula de `skillListingChars`.
- Se surgir um jeito de detectar a extensão no host, decidir se `install-skill` deve pular
  `~/.claude/skills`.
