# Operação de produção

## Worker e ativação pendente

A opção preparada é **Sanity Document Functions**. Nenhum worker Vercel ou
segundo consumidor foi instalado. O CLI é ferramenta explícita de manutenção.

A CLI autenticada acessou o serviço Blueprint, validou o manifesto e não
encontrou stacks. Isso não comprova execução implantada ou saldo de quotas.
O teste local de filtro não substitui um smoke test com provedores reais.

A [tabela oficial](https://www.sanity.io/pricing), consultada em 15/09/2026,
lista 500 mil invocações e 20 mil GB-segundos mensais por organização em
Free/Growth. Free não permite excedente de compute. A
[documentação de Functions](https://www.sanity.io/docs/functions/functions-introduction)
permite até 900 segundos. O worker reserva 2 GB e 900 segundos: uma execução
no limite consome 1.800 GB-segundos. Confirme plano, entitlement e saldo real em
**Usage → Compute** da organização antes da ativação. Os limites publicados
não são uma medição do saldo desta conta.

## Configurar Sanity, Meta, OpenAI e Vercel

1. Sanity: confirme acesso, plano e compute. Crie/selecione uma única stack
   pelo CLI instalado, revise sanity blueprints plan e implante o manifesto.
   Não execute o consumidor CLI da fila em paralelo com a Function.
2. Meta: conecte a conta Business/Creator via Instagram Login oficial, com
   instagram_business_basic. Obtenha/renove o token pelas telas administrativas
   da Meta; configure IG_ACCESS_TOKEN somente no servidor. IG_USER_ID deve
   corresponder à conta profissional. Escolha IG_API_VERSION suportada.
3. OpenAI: configure chave de projeto e limites de gasto; selecione
   OPENAI_ARTICLE_MODEL compatível com Responses/Structured Outputs e
   OPENAI_TRANSCRIBE_MODEL (padrão gpt-transcribe). OPENAI_VISION_MODEL é
   opcional e usa o modelo de artigo quando ausente.
4. Website Vercel: mantenha o build Vite atual e saída dist; configure apenas
   os identificadores Sanity públicos. Crie um Deploy Hook para a branch de
   produção e coloque a URL secreta somente na Function article-deploy.
5. Configure as variáveis no ambiente das Functions ou pelo comando instalado
   sanity functions env add. Não coloque segredos no Studio, Git, logs ou
   histórico do terminal. Um valor no .env local não chega à Function.
6. Studio Vercel: projeto separado, raiz CMS, framework Other, npm run build,
   saída dist. vercel.json fornece fallback SPA. Configure apenas variáveis
   públicas do Studio e use `SANITY_STUDIO_MODE=client` na superfície entregue
   a Alexander. Adicione a origem real https://<studio-project>.vercel.app
   e o domínio próprio ao CORS do Sanity com credenciais. Valide login e URL
   interna direta antes de transferir o editor. Preserve o Studio Sanity atual.

| Ambiente | Variáveis |
|---|---|
| Studio público | SANITY_STUDIO_PROJECT_ID, SANITY_STUDIO_DATASET, SANITY_STUDIO_MODE=client |
| Build administrativo controlado | SANITY_STUDIO_PROJECT_ID, SANITY_STUDIO_DATASET, SANITY_STUDIO_MODE=admin, SANITY_STUDIO_ENABLE_VISION=true opcional |
| Function ingestion | OPENAI_API_KEY, OPENAI_ARTICLE_MODEL, OPENAI_TRANSCRIBE_MODEL, OPENAI_VISION_MODEL opcional, IG_ACCESS_TOKEN, IG_USER_ID, IG_API_VERSION |
| Function article-deploy | VERCEL_DEPLOY_HOOK |
| Worker local/externo | SANITY_PROJECT_ID, SANITY_DATASET, SANITY_WRITE_TOKEN |
| Website build, identificadores públicos | SANITY_PROJECT_ID, SANITY_DATASET, SANITY_API_VERSION |

Functions recebem o cliente de escrita por context.clientOptions. Não configure
outro token nelas. Nenhum token de escrita pertence ao frontend ou ao website.

## Operar os dois modos do Studio

O modo client é o padrão quando `SANITY_STUDIO_MODE` não existe. Ele registra
somente a ferramenta `ingestion`; por isso `/` resolve para Create article,
`/ingestion` suporta refresh e uma rota antiga não pode montar Structure. A
navbar client mantém a sessão e logout, mas remove busca e criação genérica.

O modo admin é ativado por variável de build, sem mudança de código ou de
dataset. Ele registra Create article primeiro, Structure depois e Vision apenas
quando explicitamente habilitado. Use-o para abrir drafts, revisar e publicar.

```powershell
# Local
$env:SANITY_STUDIO_MODE='client'; npm run dev
$env:SANITY_STUDIO_MODE='admin'; npm run dev

# Bundle
$env:SANITY_STUDIO_MODE='client'; npm run build
$env:SANITY_STUDIO_MODE='admin'; npm run build
```

Como variáveis `SANITY_STUDIO_*` são públicas, nunca coloque tokens nelas. O
modo não altera roles e não deve ser descrito como barreira de segurança. A
aparência clara é tematizada como principal; a preferência light/dark continua
persistida pelo Sanity por usuário, e o dark usa pine profundo.

Antes de conceder acesso, siga [CLIENT-ACCESS.md](CLIENT-ACCESS.md). Para revogar,
remova a identidade correta em Manage > Project > Members; mudar o modo do
bundle não revoga acesso ao Content Lake.

## Caminho automático

Em Create article, escolha Instagram automatically, cole o link de post/Reel,
selecione categoria/idioma e envie. Capa, caption, transcrição e observações são
fallbacks opcionais. O link é normalizado sem visita; a API oficial consulta
somente a conta conectada, com paginação limitada.

Transcrição manual prevalece sempre; capa enviada prevalece sobre thumbnail.
Sem transcrição manual, Reel/vídeo suportado vai ao GPT Transcribe, que processa
o áudio do contêiner. Não existe dependência oculta de transcoding. Arquivos
incompatíveis ou grandes demais pedem material manual. A capa é copiada para
Sanity; a URL temporária não fica como referência permanente.

Check Instagram connection enfileira um diagnóstico server-side. A tela mostra
configuração, token/conta e última verificação bem-sucedida, sem receber token.
Renove a conexão pela Meta, atualize o segredo do servidor e teste novamente.
Uma checagem parada em waiting indica worker inativo/falho, não token válido.

## Fallback manual

Escolha Manual material. Cole caption em Original caption e transcrição no
campo próprio. Opcionalmente anexe um áudio/vídeo, capa, link original e orientação.

Caption precisa de pelo menos 240 caracteres ou transcrição de 40; são limites
mínimos de contexto, não prova de completude factual. Áudio/vídeo também pode
servir de fonte. Imagem ou caption curta sozinhas não geram artigo.

O modo Instagram aceita o mesmo material e continua quando Meta falha ou não
encontra o post. Para um job needs_input, abra Details, complete o material e
use Try again. Reenviar o mesmo link encontra o mesmo job sem substituir seus
dados. Documentos legados input_required continuam utilizáveis.

## Revisar, publicar e chegar ao site

Abra o draft. Confira fonte, voz de Alexander, avisos, título, categoria, slug,
excerpt, body, data, featured, SEO, capa e alt. As sugestões visuais ficam no job:
revise e copie/edite manualmente um alt adequado. Não use a imagem para afirmar
identidade, local, data, propriedade, cargo, números, eventos ou relações.

needs_cover significa que o texto existe: acrescente capa/alt **no artigo**.
Retry não substitui draft humano. O estado operacional não vira published;
a publicação do documento article no Sanity é a fonte dessa informação.

Salvar draft não inicia deploy. Depois de Publish humano, article-deploy faz
POST ao hook. O build lê somente article publicado, exclui drafts/releases
e gera /insights/<slug>/, metadados e listagem. Falha na leitura do Sanity
interrompe o build e preserva o deploy anterior. Remoção/unpublish também
precisa de rebuild para retirar a página estática.

## Retry e recuperação de locks

Claim e cada progresso usam revisão condicional. O draft e a revisão do job são
gravados na mesma transação. O writer reconfirma que não há artigo publicado;
revisões humanas diferentes são recusadas. Um worker antigo não escreve depois
que outra revisão assume o job.

Transcrição usa fingerprint da mídia; capa usa asset Sanity; geração usa
fingerprint de entradas/prompt e saída validada; análise usa o asset. Checkpoints
concluídos são reutilizados. Se o processo morrer entre a resposta de um provedor
e a gravação do checkpoint, existe uma janela incerta: inspecione antes do retry.
Não há promessa de cobrança exatamente uma vez em falhas remotas.

Recuperação explícita: npm run ingest -- --stale, pare workers CLI locais,
aguarde ao menos 30 minutos de um lockedAt válido e execute
npm run ingest -- --requeue <jobId>. Revisões alteradas impedem recuperação.
Não existe bypass --force nem recuperação automática por timer.

## Smoke test controlado real — obrigatório e pendente

Com credenciais e exatamente um worker ativo:

1. Confira diagnóstico Instagram, stack/deployment, conta e saldo de compute.
   Registre horários e IDs, nunca credenciais.
2. Envie um Reel conhecido da conta, com capa e alt revisados. Confirme retorno
   imediato à fila, transcrição, um draft e nenhum deploy.
3. Reenvie o link: deve existir apenas um job/artigo.
4. Teste caption/transcrição manual, link inacessível com fallback e link sem
   material. Os dois primeiros geram drafts; o último solicita contexto.
5. Edite um draft e tente retry: preserve a edição humana. Revise sugestões visuais.
6. Um humano publica um artigo controlado. Confira hook/build, listagem,
   /insights/<slug>/, compartilhamento e ausência de drafts.
7. Salve nova alteração em draft: nenhum build. Retry de publicado: sem geração.
8. Registre uso dos provedores, warnings, URL e deployment. Eventual remoção do
   artigo de teste deve ser editorial e confirmada no site após rebuild.

Não publique fixtures locais. No website, npm run build:fixtures escreve apenas
.qa-insights; o plugin recusa fixtures em produção/CI.
