# Aringleb CMS

Sanity Studio, schemas e automação editorial para aringleb.com.

O website está no repositório **Aringleb**. O CMS escreve no Sanity Content Lake;
o website Vite MPA lê artigos publicados durante o build e gera **/insights/**
e **/insights/<slug>/**. Press continua reservado à cobertura de terceiros.
A seção de Reels existente foi preservada.

## Estado da entrega

A implementação local está disponível com testes e fixtures. **Ativação em
produção e smoke test real com Meta/OpenAI continuam pendentes.** Nenhum
worker de produção foi ativado nesta entrega. A API autenticada de Blueprints
não encontrou stacks na organização/projeto. A verificação local não encontrou
chave OpenAI, credenciais Instagram, token de escrita nem Deploy Hook.

Consulte [PRODUCTION.md](PRODUCTION.md) para configuração, uso e aceite real.
Não trate a integração como publicada antes desse aceite.

## Comandos

Use as dependências já instaladas; esta correção não exige atualização.

- npm run dev — Studio em http://localhost:3333
- npm test — testes offline com efeitos injetados
- npm run typecheck — TypeScript
- npm run validate:schema — validação dos schemas
- npm run build — sanity build
- npm run build:check — verifica segredos configurados e canário no bundle

## Modos do Studio

`SANITY_STUDIO_MODE` é uma variável pública incorporada ao bundle. Valores
aceitos: `client` e `admin`; quando ausente, o padrão é `client`. Qualquer outro
valor interrompe startup/build com erro. Ela seleciona a interface e **não é um
controle de autorização**: o Content Lake continua protegido pelos papéis e
permissões do projeto Sanity.

- `client`: somente **Create article**, como primeira tela; sem Structure,
  Vision, busca global, criação genérica, draft editor ou detalhes técnicos.
- `admin`: **Create article** primeiro, depois Structure; Vision aparece somente
  com `SANITY_STUDIO_ENABLE_VISION=true`. Revisão e publicação continuam aqui.

PowerShell, desenvolvimento local:

```powershell
$env:SANITY_STUDIO_MODE='client'; npm run dev
$env:SANITY_STUDIO_MODE='admin'; npm run dev
```

PowerShell, builds separados:

```powershell
$env:SANITY_STUDIO_MODE='client'; npm run build
$env:SANITY_STUDIO_MODE='admin'; npm run build
```

O Studio entregue a Alexander deve ser construído com `client`. Para voltar ao
modo administrativo sem alterar código, defina `SANITY_STUDIO_MODE=admin` no
ambiente de build controlado e gere o bundle correspondente. Não faça os dois
modos compartilharem o mesmo deploy público se a intenção operacional for
manter a superfície administrativa separada.

O tema usa `buildTheme` de `@sanity/themer`: surface `#f5f6f3`, texto
`#191d1a`, pine `#0b4a32` e fundo escuro pine `#10291f`. O Studio persiste a
preferência de aparência por usuário; os esquemas claro e escuro foram
tematizados, sem forçar light mode por API privada.

Convite, login, papéis por plano, teste e revogação estão em
[CLIENT-ACCESS.md](CLIENT-ACCESS.md).

Baseline antes das alterações: **319 testes passando**, typecheck aprovado,
schema sem erros/warnings e builds do CMS/website aprovados.

## Arquitetura

O Studio autentica pelo Sanity, faz upload dos anexos e cria articleIngestion
em queued. O navegador não chama Meta/OpenAI nem aguarda a geração do artigo.

A Document Function process-ingestion relê o job e chama runIngestionJob()
com createIngestionEffects(). Ela também processa o diagnóstico do Instagram.
A arquitetura mantém efeitos injetados, retries limitados, locks por revisão,
identidades determinísticas, checkpoints e escrita transacional do draft.

OpenAI Responses com Structured Outputs gera dados validados antes da escrita.
GPT Transcribe processa áudio/vídeo suportado. A análise visual opcional mantém
sugestões no job, sem alimentar os fatos do artigo. As proteções editoriais em
src/ingestion/prompt.mjs permanecem. Não há pesquisa aberta na internet.

A integração Meta **está implementada**: Instagram Login, graph.instagram.com,
conta Business/Creator, permissão instagram_business_basic e paginação limitada.
Não há scraping, download não oficial nem fetch de URL arbitrária do usuário.

Somente drafts.article.* são escritos pelo pipeline. Artigos publicados e
drafts editados por humanos são protegidos. Publish é uma ação humana.
A Function article-deploy chama o Deploy Hook após mudanças publicadas/remoção,
nunca após salvar um draft.

## Configuração e compatibilidade

Somente SANITY_STUDIO_* pode alcançar o bundle do Studio. .env.example documenta
as variáveis sem credenciais. Os segredos das Functions são separados do .env.

Projeto público: jzyfrwem; dataset production; organização o1au82ke3.
O dataset é público: não coloque material confidencial nele. O Studio continua
em https://aringleb-cms.sanity.studio. O application ID existente foi preservado.
vercel.json também prepara hospedagem SPA do Studio na Vercel.

Caption manual usa suppliedCaption; suppliedTranscript preserva seu significado.
Novos jobs insuficientes usam needs_input. Documentos antigos com input_required
continuam reconhecidos. Categorias ficam em src/content/categories.mjs;
a seleção do editor prevalece sobre a sugestão do modelo.

O article contém Portable Text, capa, alt revisável, SEO, referência à fonte,
proveniência e avisos editoriais/factuais. Não há status published no ingestion.

## Social sync preservado

socialPost continua separado do artigo. Os campos de máquina são protegidos
por src/social/field-ownership.mjs. Title, subtitle, featured e archived são
editoriais. A sincronização reconcilia campos de máquina no publicado e no draft
usando perspective raw, sem substituir a curadoria humana. Ausência numa página
da API não significa exclusão. Capas são copiadas para Sanity. O workflow
continua manual, sem introduzir outro consumidor da fila de artigos.
