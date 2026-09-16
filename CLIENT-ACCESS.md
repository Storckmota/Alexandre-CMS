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
| Free | Administrator | Sim, em princípio | Escreve/publica e administra todo o projeto. É amplo demais; não conceder sem decisão explícita. |
| Growth | Contributor | Não presumir | Escreve drafts, sem publicar. O job é `liveEdit`, criado diretamente como `queued`, e não é draft. Requer teste controlado. |
| Growth | Editor | Sim, em princípio | Cria/edita/publica em todos os datasets, sem administrar infraestrutura. É mais amplo que a interface client. |
| Growth | Developer / Administrator | Não recomendado | Acesso técnico ou administrativo desnecessário para somente enviar material. |
| Enterprise | Custom role | A estudar | Pode limitar recursos/tipos, se o plano contratado oferecer custom roles. |

### Free

Free oferece, para este caso, Administrator e Viewer. Viewer não consegue enviar
o job. Administrator é amplo demais para um cliente que deveria apenas enviar
material. Se a restrição for obrigatória no backend, será preciso mudar de plano
ou adotar um portal separado. Não atribua Administrator automaticamente.

### Growth

Contributor trabalha com conteúdo em draft. `articleIngestion` usa `liveEdit:
true`, nasce diretamente como documento operacional `queued` e sustenta a fila;
portanto, não se deve presumir que Contributor o cria. A documentação oficial
define Contributor como draft-only, mas não valida especificamente este schema.
Não houve teste controlado de papel porque isso exigiria plano/membro de teste e
alteração de acesso real, ambos fora do escopo.

Se o teste confirmar que somente Editor cria o job, registre que Editor também
tem acesso de escrita mais amplo ao conteúdo do dataset. O modo client esconde
essa complexidade, mas não reduz a permissão no backend e não é isolamento de
segurança.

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

Para o primeiro fluxo, Alexander envia material e acompanha o processamento no
modo client. Revisão do draft e publicação permanecem no modo admin. Se nenhum
papel de mínimo privilégio conseguir criar o documento operacional, trate isso
como decisão de plano/arquitetura — nunca como justificativa automática para
Administrator.

## Testar sem compartilhar credenciais

1. Use uma identidade de teste separada e o papel escolhido para o plano.
2. Envie o convite para essa identidade; não entregue a senha a outra pessoa.
3. Aceite usando o método de login que será testado.
4. Abra `/ingestion`, envie uma fixture não confidencial e confirme um único job.
5. Confira histórico, retry permitido e ausência das superfícies administrativas.
6. No modo admin, confirme separadamente revisão e publicação com uma conta autorizada.
7. Remova a identidade de teste em **Manage > Project > Members** ao concluir.

## Revogar acesso

Em <https://www.sanity.io/manage>, abra o projeto `jzyfrwem`, entre em
**Members**, identifique a conta pelo método de login e remova o membro correto.
Depois, confirme que a identidade não abre mais o projeto. Revogação de membro é
a barreira de autorização; mudar o Studio de `client` para `admin` não revoga
nem concede acesso.
