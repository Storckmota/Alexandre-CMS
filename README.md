# Aringleb CMS

Sanity Studio, schemas e automação editorial para o site Aringleb.

## Estado da entrega

**Code ready / production activation pending.** O fluxo, as Sanity Functions e
os testes estão preparados localmente, mas isso não significa que a automação
esteja ativa. Nenhuma Stack implantada foi confirmada neste projeto, as
credenciais reais não fazem parte do repositório e o smoke test com
Instagram/OpenAI/Vercel ainda precisa ser executado após a ativação autorizada.

Não execute `sanity blueprints deploy`, não crie recursos pagos e não publique
conteúdo real sem autorização explícita. O roteiro de ativação fica em
[PRODUCTION.md](PRODUCTION.md).

## Experiência do cliente

O modo `client` abre diretamente em **Create article** e oferece um único fluxo:

1. colar obrigatoriamente o link original de um post ou Reel do Instagram;
2. escolher **Import from Instagram** ou **Use material I provide**;
3. adicionar material de apoio, capa e configurações do artigo;
4. clicar uma vez em **Send for processing**.

A importação automática usa somente a API oficial e encontra apenas publicações
da conta profissional conectada. Não existe scraping ou importação automática de
contas de terceiros. O modo manual ainda exige o link original e uma legenda
completa, transcrição ou áudio/vídeo transcrevível; imagem isolada não é fonte
factual suficiente.

Reenvios do mesmo permalink complementam jobs corrigíveis com revisão
condicional. Jobs em execução, prontos ou publicados não são sobrescritos, e o
ID determinístico impede dois artigos para a mesma origem.

## Processamento e publicação

O navegador apenas envia assets e cria/atualiza `articleIngestion` usando a
sessão Sanity do usuário. Ele não recebe chaves da OpenAI, tokens da Meta, token
de escrita ou Deploy Hook.

`process-ingestion` coleta o material, transcreve quando necessário, gera um
artigo validado e grava um draft protegido contra edição concorrente. A
publicação automática é uma política exclusivamente server-side:

- `ARTICLE_AUTO_PUBLISH=true`: publica somente quando fonte, material, campos,
  capa, alt, warnings e validações passam; publicação e recibo do job são uma
  transação idempotente.
- ausente ou diferente de `true`: conserva o draft para revisão humana.
- qualquer gate reprovado: mantém o draft quando aplicável, marca **Needs your
  attention** e não dispara o rebuild.

Depois que um `article` publicado muda, `article-deploy` deduplica a revisão e
faz uma única chamada ao `VERCEL_DEPLOY_HOOK`. Drafts nunca disparam deploy.

## Modos do Studio

`SANITY_STUDIO_MODE` é pública e incorporada ao bundle. Ela simplifica a
interface; não concede nem restringe permissões no Content Lake.

- `client` (padrão): Create article apenas, tema Aringleb sempre claro, sem
  Structure, Vision, busca, criação genérica, releases ou anúncios.
- `admin`: Create article e Structure; Vision aparece somente com
  `SANITY_STUDIO_ENABLE_VISION=true`.

```powershell
$env:SANITY_STUDIO_MODE='client'; npm run dev
$env:SANITY_STUDIO_MODE='admin'; npm run dev
```

Convite, papéis e a limitação real de Viewer estão em
[CLIENT-ACCESS.md](CLIENT-ACCESS.md).

## Credenciais e configuração

Somente identificadores e flags públicas `SANITY_STUDIO_*` pertencem ao build do
Studio. Segredos ficam nas Functions:

| Function | Obrigatórias | Opcionais com default seguro |
|---|---|---|
| `process-ingestion` | `OPENAI_API_KEY` | `IG_ACCESS_TOKEN`, `IG_USER_ID` para importação automática; `IG_API_VERSION`, `OPENAI_ARTICLE_MODEL`, `OPENAI_TRANSCRIBE_MODEL`, `OPENAI_VISION_MODEL`; `ARTICLE_AUTO_PUBLISH` |
| `article-deploy` | `VERCEL_DEPLOY_HOOK` para rebuild automático | — |

`IG_ACCESS_TOKEN` e `IG_USER_ID` são necessários quando a coleta automática do
Instagram deve funcionar. A geração pode operar a partir de material manual sem
eles. Não use prefixo `SANITY_STUDIO_` em segredos.

## Desenvolvimento e verificação

Use as dependências já instaladas; esta implementação não requer atualização.

```powershell
npm test
npm run typecheck
npm run validate:schema
npm run build
npm run build:check
```

`npm run build:check` examina o bundle gerado e falha se encontrar valores de
segredos configurados ou o canário de teste. A matriz de aceite e os limites da
verificação local estão em [VERIFICATION.md](VERIFICATION.md).
