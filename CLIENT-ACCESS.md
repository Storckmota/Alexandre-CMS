# Acesso do cliente ao Aringleb CMS

Este documento descreve o convite e a escolha de papel sem incluir credenciais.
Não execute o convite antes de confirmar o plano, o método de login e a
responsabilidade editorial do cliente.

> Ocultar elementos do Studio reduz complexidade e evita navegação acidental.
> A autorização real continua sendo definida pelos papéis e permissões do
> projeto Sanity.

`SANITY_STUDIO_MODE=client` é uma configuração pública incorporada ao bundle.
Ela simplifica a interface; não restringe o Content Lake e não substitui roles.

## Convite pela interface

1. Acesse <https://www.sanity.io/manage>.
2. Abra o projeto **Alexander Ringleb**, ID público `jzyfrwem`.
3. Abra **Members**.
4. Selecione **Invite member**.
5. Informe o e-mail real do cliente.
6. Escolha o papel somente depois de confirmar o plano e a responsabilidade editorial.
7. Envie o convite.
8. O cliente aceita o convite e entra usando o mesmo método de login associado ao convite.
9. Envie ao cliente o link direto: <https://aringleb-cms.sanity.studio/ingestion>.

Alternativa por CLI, apenas documentada — não executada nesta tarefa:

```text
npx sanity users invite CLIENT_EMAIL --project-id jzyfrwem --role ROLE
```

Não use e-mail fictício no código, não crie senha compartilhada e não reutilize
a conta do desenvolvedor.

## Método de login

Google, GitHub e e-mail/senha podem criar identidades Sanity diferentes mesmo
quando usam o mesmo endereço. O cliente deve aceitar o convite e continuar
usando o mesmo método.

Se ele entrar por outro método e aparecer sem projetos, os dados não foram
perdidos: provavelmente foi aberta outra identidade. Contas não podem ser
fundidas. Um administrador deve remover o membro incorreto e reenviar o convite
para a identidade correta.

Referências oficiais: [Roles](https://www.sanity.io/docs/user-guides/roles),
[Manage your account](https://www.sanity.io/docs/platform-management/manage-your-account)
e [Users CLI](https://www.sanity.io/docs/cli-reference/users).

## Matriz de decisão por plano

| Plano | Papel | Pode enviar o job atual? | Escopo e decisão |
|---|---|---:|---|
| Free | Viewer | Não | Somente leitura; não cria `articleIngestion` nem assets. |
| Free | Administrator | Sim | Cria o job e envia assets, mas também administra todo o projeto. É amplo; conceder somente por decisão explícita. |
| Growth | Contributor | Não usar para este fluxo | É orientado a drafts; `articleIngestion` é `liveEdit` e nasce como documento operacional. |
| Growth | Editor | Sim | Cria o job e envia assets com permissões mais adequadas que Administrator, embora ainda escreva amplamente no dataset. |
| Growth | Developer / Administrator | Não recomendado | Acesso técnico ou administrativo desnecessário para somente enviar material. |
| Enterprise | Custom role | A estudar | Pode limitar recursos/tipos, se o plano contratado oferecer custom roles. |

### Free

Free oferece, para este caso, Administrator e Viewer. Viewer não consegue enviar
o job. Administrator consegue usar o fluxo, mas recebe poderes administrativos
amplos. Se o cliente precisar enviar no plano Free, esse trade-off deve ser
aceito explicitamente; não atribua Administrator automaticamente.

### Growth

Use Editor para este fluxo. Contributor é draft-only, enquanto
`articleIngestion` usa `liveEdit: true` e é criado diretamente como documento
operacional `queued`; ele não é uma opção suportada aqui. Editor também possui
acesso de escrita mais amplo ao conteúdo do dataset. O modo client esconde a
complexidade, mas não reduz essa permissão e não é isolamento de segurança.

### Enterprise

Custom roles podem limitar documentos por recurso/filtro. Uma role para este
fluxo precisaria avaliar, no mínimo:

- criar, ler e atualizar `articleIngestion` para envio, histórico e retry;
- criar assets de imagem e arquivo para capa e mídia;
- ler/criar/atualizar o singleton `integrationStatus` se o diagnóstico do
  Instagram continuar disponível;
- decidir se o histórico pode mostrar todos os jobs ou apenas um subconjunto;
- não conceder uma role ampla adicional, pois permissões Sanity são aditivas.

Não crie a custom role antes de confirmar que o plano oferece o recurso. Não
faça chamadas à Access API para descobrir isso durante o convite.

## Recomendação operacional

- Em **Growth**, use Editor: é a opção adequada para criar o job e os assets sem
  conceder administração da infraestrutura.
- Em **Free**, Administrator funciona, mas é amplo. Viewer não é uma alternativa
  funcional para envio.
- Se o requisito for manter o usuário como Viewer e ainda aceitar submissões,
  a solução correta é um portal/API separado, autenticado e server-side. Esse
  serviço receberia uploads, validaria identidade/autorização e criaria o job
  com credenciais próprias. Essa arquitetura é futura e não foi criada
  silenciosamente neste projeto.

Quando `ARTICLE_AUTO_PUBLISH=true`, o usuário não precisa de permissão de Publish
para o passo automático: quem publica é a Function server-side depois dos gates.
Isso não reduz as permissões amplas que Administrator/Editor já possuem fora da
superfície client.

## Testar sem compartilhar credenciais

1. Use uma identidade de teste separada e o papel escolhido para o plano.
2. Envie o convite para essa identidade; não entregue a senha a outra pessoa.
3. Aceite usando o método de login que será testado.
4. Abra `/ingestion`, envie uma fixture não confidencial e confirme um único job.
5. Confira histórico, retry permitido e ausência das superfícies administrativas.
6. Com autopublicação ativa, confirme que a Function publica apenas quando todos
   os gates passam. Com a flag desligada, confirme separadamente revisão e
   publicação manual no modo admin.
7. Remova a identidade de teste em **Manage > Project > Members** ao concluir.

## Revogar acesso

Em <https://www.sanity.io/manage>, abra o projeto `jzyfrwem`, entre em
**Members**, identifique a conta pelo método de login e remova o membro correto.
Depois, confirme que a identidade não abre mais o projeto. Revogação de membro é
a barreira de autorização; mudar o Studio de `client` para `admin` não revoga
nem concede acesso.
