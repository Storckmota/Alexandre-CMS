# Operação e ativação de produção

## Estado atual

**Code ready / production activation pending.** O manifesto declara duas Sanity
Functions, mas nenhuma Stack implantada foi confirmada para este projeto e não
foi executado smoke test com provedores reais. Não trate a automação como ativa
até concluir todas as etapas deste documento.

- `process-ingestion`: coleta Instagram, transcrição, geração e gates de
  publicação.
- `article-deploy`: diagnóstico do hook e rebuild após mudança publicada.
- nenhum worker Vercel adicional deve consumir a mesma fila;
- `npm run ingest` é manutenção local explícita, não um segundo worker para
  deixar rodando em paralelo.

Não faça deploy, não crie Stack e não habilite cobrança sem autorização
explícita do responsável pelo projeto.

## Onde cada configuração pertence

| Ambiente | Variáveis |
|---|---|
| Studio público | `SANITY_STUDIO_PROJECT_ID`, `SANITY_STUDIO_DATASET`, `SANITY_STUDIO_MODE=client` |
| Build administrativo controlado | as anteriores, `SANITY_STUDIO_MODE=admin`, `SANITY_STUDIO_ENABLE_VISION=true` opcional |
| Function `process-ingestion` | `OPENAI_API_KEY`; `IG_ACCESS_TOKEN` e `IG_USER_ID` para importação automática; `ARTICLE_AUTO_PUBLISH`; modelos/versão opcionais |
| Function `article-deploy` | `VERCEL_DEPLOY_HOOK` |
| Worker local de manutenção | `SANITY_PROJECT_ID`, `SANITY_DATASET`, `SANITY_WRITE_TOKEN` |
| Website | identificadores públicos do Sanity, sem token de escrita |

Variáveis opcionais de `process-ingestion`, quando o default do código for
aceitável: `IG_API_VERSION`, `OPENAI_ARTICLE_MODEL`,
`OPENAI_TRANSCRIBE_MODEL` e `OPENAI_VISION_MODEL`.

O runtime fornece o cliente de escrita às Functions por `context.clientOptions`.
Não configure `SANITY_WRITE_TOKEN` nelas. Nunca coloque `OPENAI_API_KEY`,
`IG_ACCESS_TOKEN`, `VERCEL_DEPLOY_HOOK` ou outro segredo no projeto Vercel do
Studio, em `.env.example`, no Git ou em variável com prefixo
`SANITY_STUDIO_`.

## Pré-requisitos humanos

1. Confirmar no Sanity o plano, a disponibilidade de Functions, o saldo de
   compute e quem pode criar/implantar a Stack.
2. Confirmar uma conta Instagram Business/Creator conectada pelo fluxo oficial
   Instagram Login com `instagram_business_basic`.
3. Criar uma chave de projeto OpenAI com limites de gasto apropriados.
4. Criar um Deploy Hook Vercel para a branch de produção do website.
5. Escolher um post/Reel controlado da conta profissional e uma capa com alt
   verificável para o smoke test.

O diagnóstico só informa **Instagram connected** depois que a API oficial
confirma token, conta e tipo profissional. A existência de uma variável não é
suficiente.

## Implantar exatamente uma Stack

Os comandos abaixo são documentação; não foram executados nesta entrega. Use o
CLI do projeto e substitua placeholders apenas no ambiente autorizado.

Se ainda não houver configuração local/Stack, inicialize uma única vez:

```powershell
npx sanity blueprints init . --blueprint-type ts --stack-name <STACK_NAME> --project-id <PROJECT_ID>
```

Se a Stack já existir, selecione-a em vez de criar outra:

```powershell
npx sanity blueprints config --edit --project-id <PROJECT_ID> --stack <STACK_NAME_OR_ID>
```

Revise o plano e, somente após aprovação explícita, implante:

```powershell
npx sanity blueprints plan --stack <STACK_NAME_OR_ID>
npx sanity blueprints deploy --stack <STACK_NAME_OR_ID> --message "Enable Aringleb article automation"
npx sanity blueprints info --stack <STACK_NAME_OR_ID> --verbose
```

`--stack` seleciona uma Stack existente; não cria outra quando o nome não é
encontrado. Não execute dois consumidores da fila.

## Configurar variáveis das Functions

As Functions precisam existir em uma Stack implantada antes de `functions env
add`. Os valores abaixo são placeholders, não credenciais reais.

```powershell
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion OPENAI_API_KEY "<OPENAI_API_KEY>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion IG_ACCESS_TOKEN "<IG_ACCESS_TOKEN>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion IG_USER_ID "<IG_USER_ID>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion ARTICLE_AUTO_PUBLISH "true"
npx sanity functions env add --stack <STACK_NAME_OR_ID> article-deploy VERCEL_DEPLOY_HOOK "<VERCEL_DEPLOY_HOOK>"
```

Somente quando for necessário substituir os defaults:

```powershell
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion IG_API_VERSION "<SUPPORTED_VERSION>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion OPENAI_ARTICLE_MODEL "<MODEL>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion OPENAI_TRANSCRIBE_MODEL "<MODEL>"
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion OPENAI_VISION_MODEL "<MODEL>"
```

Verifique apenas os nomes; o CLI não mostra os valores:

```powershell
npx sanity functions env list --stack <STACK_NAME_OR_ID> process-ingestion
npx sanity functions env list --stack <STACK_NAME_OR_ID> article-deploy
npx sanity blueprints info --stack <STACK_NAME_OR_ID> --verbose
```

Evite colar valores reais em documentos, issues, logs ou transcrições de
terminal. Use o mecanismo seguro de operação adotado pela organização.

## Política de publicação automática

`ARTICLE_AUTO_PUBLISH=true` é lida apenas no servidor. Ela não ignora os gates:

- a origem precisa ser um permalink Instagram válido e resolvido no job;
- precisa existir legenda completa, transcrição ou áudio/vídeo transcrito;
- título, slug, excerpt, corpo, categoria e idioma precisam ser válidos;
- capa e alt precisam existir e passar os limites do schema;
- warnings factuais ou visuais não resolvidos impedem publicação;
- artigo publicado prévio ou edição humana no draft impedem sobrescrita;
- draft, documento publicado e estado do job são protegidos por revisões e
  gravados pela transação apropriada.

Quando todos os gates passam, o job fica **Published**. Caso contrário, o draft
é preservado quando aplicável, o histórico mostra **Needs your attention** e
nenhum deploy é solicitado.

Para desativar a publicação automática sem remover as Functions:

```powershell
npx sanity functions env add --stack <STACK_NAME_OR_ID> process-ingestion ARTICLE_AUTO_PUBLISH "false"
```

Para remover a configuração e voltar ao default seguro (draft):

```powershell
npx sanity functions env remove --stack <STACK_NAME_OR_ID> process-ingestion ARTICLE_AUTO_PUBLISH
```

Depois confirme com `functions env list`. Não destrua a Stack como forma de
desligar apenas a autopublicação.

## Modos e acesso

O build entregue ao cliente usa `SANITY_STUDIO_MODE=client`. Esse modo força o
tema claro, abre Create article e remove Structure, Vision, busca, criação
genérica, releases e anúncios. O modo `admin` preserva as ferramentas editoriais
para o desenvolvedor.

A interface não é autorização:

- Free + Administrator: consegue enviar, mas recebe acesso administrativo
  amplo;
- Growth + Editor: consegue enviar com papel mais adequado, ainda com escrita
  ampla no dataset;
- Viewer: somente leitura, sem upload e sem criação de `articleIngestion`;
- um Viewer só poderia enviar por um portal/API server-side separado e
  autenticado, arquitetura que este projeto não cria.

Veja [CLIENT-ACCESS.md](CLIENT-ACCESS.md) antes de convidar alguém.

## Smoke test controlado de produção

Execute somente depois de Stack, variáveis e autorização estarem confirmadas.

1. Rode `blueprints info`, `functions env list` para ambas as Functions e abra
   `blueprints logs --watch --stack <STACK_NAME_OR_ID>`. Registre IDs e horários,
   nunca valores de credenciais.
2. No Studio client com uma conta Editor/Administrator, clique **Check
   automation**. Confirme **Automation ready**. Se o Instagram falhar, valide a
   conta profissional e o token pela Meta; não aceite “variável existe” como
   prova.
3. Envie um post/Reel conhecido da conta, com material suficiente, capa e alt.
   Confirme a sequência Waiting → Collecting material/Transcribing → Writing
   article → Published.
4. No Sanity, confirme exatamente um `articleIngestion`, um `article` publicado,
   nenhum draft duplicado e um único `siteDeployReceipt` para a revisão.
5. Na Vercel, confirme exatamente uma chamada/deployment disparado pelo hook.
   Depois verifique a listagem e `/insights/<slug>/` no site publicado.
6. Reenvie o mesmo permalink sem alteração. Confirme que job, artigo e deploy
   não duplicam.
7. Teste fallback: use um link que a conta conectada não encontra e forneça uma
   legenda completa ou transcrição. Confirme publicação única a partir do
   material fornecido.
8. Teste cada trava separadamente: legenda curta/imagem isolada, falta de capa,
   falta de alt e warning factual. Confirme **Needs your attention**, draft
   preservado quando aplicável e zero chamadas ao Deploy Hook.
9. Edite manualmente um draft de teste antes de reenviar. Confirme que a edição
   não é sobrescrita e que o job pede atenção.
10. Desative `ARTICLE_AUTO_PUBLISH`, envie uma fixture controlada e confirme
    draft/Ready for review sem publicação e sem deploy. Reative somente após a
    decisão operacional.

Resultado de aceite mínimo: Function realmente executada, diagnóstico oficial
confirmado, artigo publicado uma vez, site reconstruído uma vez e gates negativos
comprovados. Até lá, o estado continua **code ready / production activation
pending**.

## Recuperação e observabilidade

```powershell
npx sanity blueprints logs --watch --stack <STACK_NAME_OR_ID>
npm run ingest -- --stale
npm run ingest -- --requeue <JOB_ID>
```

Antes de requeue manual, pare qualquer worker CLI, aguarde pelo menos 30 minutos
do `lockedAt` e inspecione o job. Revisões condicionais impedem tomar um lock
ativo, e checkpoints evitam repetir trabalho quando possível. Não existe bypass
`--force` nem promessa de cobrança exatamente uma vez entre resposta remota e
checkpoint.
