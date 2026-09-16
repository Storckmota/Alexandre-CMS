# Verificação da entrega — 15/09/2026

## Resultado e limites

Implementação local concluída e validada. **Produção ainda não ativada**:
nenhuma stack/Function implantada foi encontrada, e não há credenciais locais
de Meta/OpenAI nem Deploy Hook. O smoke test real permanece obrigatório em
PRODUCTION.md. Não houve publicação automática, deploy remoto ou alteração
de dependências nesta entrega.

A sessão do navegador alcançou a tela de login do Sanity; a revisão do formulário
com uma conta autenticada continua no aceite humano. O Studio Sanity hospedado
foi preservado. O servidor local reiniciado está em http://localhost:3333.

## Baseline

Antes das alterações: CMS com 319 testes passando, typecheck aprovado,
schema com 0 erros/0 warnings e build aprovado. Build original do website aprovado.
O site não possuía suíte de testes ou typecheck; continua Vite MPA em JavaScript.

Os dois diretórios já tinham alterações não commitadas, inclusive package-lock
do CMS e componentes visuais do website. Foram preservadas; não representam
atualização de dependências feita nesta entrega.

## Verificações

- CMS: **354 testes**, sem regressão dos 319 anteriores.
- Website: **11 testes**, todos aprovados.
- TypeScript CMS: aprovado.
- Schema Sanity: 0 erros e 0 warnings.
- Build CMS: aprovado; somente SANITY_STUDIO_PROJECT_ID e
  SANITY_STUDIO_DATASET incluídos pelo build nesta configuração.
- Bundle: 391 arquivos públicos verificados; segredo canário ausente.
- Build website real: aprovado, leitura pública do Sanity sem token.
  A leitura real não encontrou artigos publicados; páginas de artigo foram
  verificadas com fixtures locais separadas.
- Build de fixtures: aprovado, duas páginas em .qa-insights.
- Navegador: listagem e artigo em 1440, 768 e 390 px, sem overflow horizontal,
  imagens quebradas, falhas de rede ou erros de console.
- Teclado: foco visível e links de artigos alcançáveis.
- Links: páginas novas responderam 200; destinos internos existentes e âncoras
  foram conferidos nos arquivos do website.
- Studio local: login renderizado em localhost:3333, sem erro de console.
  Import ComposeIcon pelo subpath; não restaram imports da raiz @sanity/icons
  nos arquivos do aplicativo examinados. Não foi necessário apagar cache.
- Blueprint: manifesto validado; teste GROQ confirma queued e rejeita progresso,
  restringe diagnóstico ao singleton e exclui drafts do deploy.
- Runtime Function local: process-ingestion e article-deploy transpilados e
  invocados com payloads controlados sem ID. Ambos encerraram com segurança,
  sem ler/criar documentos nem chamar provedores. Foi corrigida a exportação
  nomeada handler exigida pelo runtime instalado.
- Serviço real Blueprints: autenticado e online; nenhuma stack encontrada
  na organização. Plano/saldo efetivo ainda precisam de confirmação administrativa.

Os testes cobrem mídia da conta, fallback com/sem material, caption própria,
precedências de transcrição/capa, fonte curta ou só imagem, vídeo, retries
Meta/OpenAI, reutilização de checkpoints, concorrência de claims, fencing após
recuperação, draft humano, publicado, análise visual isolada dos fatos,
diagnóstico sem segredos, renderização Portable Text e deploy sem drafts.

Capturas e relatório de navegador ficam localmente em
.sanity/verification (não publicados), copiados do diretório temporário de QA.

## Arquivos desta entrega

CMS — interface e schemas:

- src/studio/ingestion/tool.ts
- src/studio/ingestion/IngestionTool.tsx
- src/studio/ingestion/submit.ts
- src/studio/ingestion/useIngestions.ts
- src/studio/ingestion/InstagramStatus.tsx
- schemaTypes/article.ts
- schemaTypes/articleIngestion.ts
- schemaTypes/integrationStatus.ts
- schemaTypes/index.ts
- sanity.config.ts
- vercel.json

CMS — pipeline e integrações:

- src/ingestion/pipeline.mjs
- src/ingestion/submission.mjs
- src/ingestion/states.mjs
- src/ingestion/ownership.mjs
- src/ingestion/recovery.mjs
- src/ingestion/errors.mjs
- src/ingestion/redact.mjs
- src/ingestion/worker.mjs
- src/integrations/sanity-writer.mjs
- src/integrations/openai-vision.mjs
- src/integrations/openai-article.mjs
- src/integrations/openai-transcribe.mjs
- src/integrations/openai.mjs
- src/integrations/instagram-auth.mjs
- src/integrations/instagram-diagnostics.mjs
- src/integrations/http.mjs
- src/integrations/media-fetch.mjs
- src/deploy/trigger.mjs
- functions/process-ingestion/index.ts
- functions/article-deploy/index.ts
- sanity.blueprint.ts
- scripts/process-ingestion.mjs
- scripts/check-bundle.mjs

CMS — testes e documentação:

- src/ingestion/production.test.mjs
- src/ingestion/blueprint.test.mjs
- src/ingestion/states.test.mjs
- src/integrations/production.test.mjs
- src/integrations/sanity-writer.test.mjs
- src/integrations/openai.test.mjs
- src/integrations/instagram-client.test.mjs
- package.json (comandos; dependências preservadas)
- .env.example
- README.md
- PRODUCTION.md
- VERIFICATION.md

Website:

- scripts/insights/content.mjs
- scripts/insights/render.mjs
- scripts/insights/vite-plugin.mjs
- scripts/insights/fixtures.mjs
- scripts/insights/build-fixtures.mjs
- scripts/insights/content.test.mjs
- css/articles.css
- insights/index.html
- vite.config.js
- package.json (comandos; dependências preservadas)
- .gitignore
- .env.example
- README.md

## Pendências de aceite humano

Configurar credenciais server-side, confirmar conta profissional e quotas
efetivas, criar/implantar uma única stack, configurar o Deploy Hook e fazer o
smoke test real completo. Para Studio Vercel, provisionar domínio, configurar
CORS e testar login/rotas autenticadas antes de transferir o editor.
