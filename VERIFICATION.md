# Verificação da entrega — 17/09/2026

## Estado

**Code ready / production activation pending.** O código foi implementado e
validado localmente. Nenhuma stack de Sanity Functions foi implantada, nenhum
segredo foi configurado e nenhum deploy de produção foi executado nesta entrega.

`AGENTS.md` não existe neste workspace, em diretórios pais acessíveis nem no
histórico Git consultado. Os demais arquivos pedidos foram lidos integralmente
antes das alterações. Mudanças preexistentes no worktree foram preservadas.

## Verificações executadas

| Verificação | Resultado |
| --- | --- |
| `npm test` | 385/385 testes aprovados |
| `npm run typecheck` | aprovado, 0 erros |
| `npm run validate:schema` | 0 erros, 0 warnings |
| `SANITY_STUDIO_MODE=client npm run build` | aprovado |
| `npm run build:check` | 391 arquivos públicos; nenhum segredo configurado ou canário de teste |
| `git diff --check` | aprovado; apenas avisos de normalização LF/CRLF do Git |

O build informou somente estas variáveis públicas no JavaScript:
`SANITY_STUDIO_PROJECT_ID`, `SANITY_STUDIO_DATASET` e `SANITY_STUDIO_MODE`.
`OPENAI_API_KEY`, `IG_ACCESS_TOKEN`, `IG_USER_ID`, `SANITY_WRITE_TOKEN`,
`VERCEL_DEPLOY_HOOK` e `ARTICLE_AUTO_PUBLISH` não apareceram em `dist`.

## Cobertura relevante

Os testes exercitam os dois caminhos com link obrigatório e URL válida, mínimo
factual do caminho manual, precedência de transcrição e capa fornecidas,
permissões Editor/Administrator e bloqueio de Viewer, reenvio condicional sem
duplicação, proteção de jobs em execução ou publicados, fencing por revisão,
gates de autopublicação, ausência de capa/alt, warnings, publicação idempotente,
um único acionamento do Deploy Hook, diagnóstico sanitizado, modo client, tema
claro, superfície sem ferramentas administrativas e auditoria de segredos.

## Verificação visual

Os contratos responsivos, foco visível, teclado, reduced motion, mensagens de
erro e tema claro são cobertos por testes e estilos do projeto. A inspeção
visual pós-build em navegador real não pôde ser concluída nesta sessão: o
controlador de navegador disponível expirou e os navegadores Chrome/IAB não
ficaram acessíveis. A captura existente em `.sanity/verification` é anterior a
esta mudança e não foi usada como evidência do resultado atual.

Também não havia uma identidade de teste autenticada para validar a tela após
login. Portanto, desktop 1440, tablet 1024/768, mobile 390, janela anônima e o
ciclo logout/login permanecem itens obrigatórios do aceite visual antes da
ativação.

## Limites de produção

- As Functions ainda não estão implantadas; um envio real não será processado.
- OpenAI, Instagram profissional e Deploy Hook ainda precisam das credenciais
  server-side descritas em `PRODUCTION.md`.
- A confirmação “Instagram connected” depende do diagnóstico real da API
  oficial, não da mera presença de variável.
- O recibo de deploy garante no máximo uma chamada por revisão publicada. Se a
  chamada externa falhar depois de iniciada, o estado é exposto como indisponível
  e exige verificação operacional; não há repetição automática ambígua.
- O smoke test de produção e o aceite visual autenticado ainda são obrigatórios.

## Ativação

O roteiro com placeholders, implantação de uma única stack, configuração de
segredos, verificação, smoke test e desativação da autopublicação está em
`PRODUCTION.md`. Ele não deve ser executado até o administrador fornecer as
credenciais e autorizar explicitamente a ativação.
