# Administração das lojas (`/administracao`)

Painel de quem é dono da plataforma: aprovar lojas novas, acompanhar as que usam e ler o que lojas e motoboys relatam. Migration `20261231120000_platform_admin.sql`, Edge Function `admin-alerts`, app do motoboy 1.0.18.

## Situação de cada loja

`private.store_accounts.status` e `public.restaurants.is_active` mudam juntos, só em `admin_review_store`.

| Situação | Como chega | O que a loja vê |
| --- | --- | --- |
| `PENDING` | cadastro novo no site | `/aguardando`: "Recebemos o cadastro"; o painel abre sozinho na aprovação |
| `ACTIVE` | aprovada ou reativada | o painel |
| `SUSPENDED` | suspensa | "O painel da sua loja está pausado", com WhatsApp da RPM |
| `REFUSED` | recusada | "O cadastro não foi aprovado", com WhatsApp; pode ser aprovada depois |

- **As lojas que já existem entram como `ACTIVE`** e nada muda para elas.
- **O bloqueio é no banco.** `private.is_restaurant_member/manager/owner`, `can_view_courier`, `can_view_profile` e os convites passam a exigir loja ativa; os comandos já exigiam (`require_restaurant_member`). A tela só escolhe a página.
- **Suspender não derruba quem está na rua.** `start_route` deixou de exigir loja ativa: a rota já montada e liberada sai, entrega e volta. Não entram pedido, rota nova nem turno novo. Nada é apagado.
- **Teste grátis e mensalidade só avisam.** Nenhuma data bloqueia a loja. O pagamento é marcado à mão.
- **Um login não acumula cadastros:** com uma loja esperando, recusada ou suspensa, criar outra dá `RPM_STORE_WAITING`.
- O cadastro do motoboy não mudou. O celular da loja passou a ser obrigatório na tela de cadastro.

## Quem administra

Uma linha em `private.platform_admins`, criada à mão. Nenhuma função da API cria administrador, e toda função `admin_*` confere essa tabela.

```sql
-- No SQL Editor do projeto, com o e-mail do login que vai administrar (não gravar o e-mail no repositório).
insert into private.platform_admins (user_id)
select id from auth.users where lower(email) = lower('<e-mail do login>') and email_confirmed_at is not null
returning user_id;
```

Tem que voltar uma linha. Quem administra e não tem loja cai direto em `/administracao`; quem também tem loja usa o link no menu da loja.

## Mensagens: "Relatar erro ou sugestão"

- No menu da loja e no menu do app do motoboy, pela RPC `submit_feedback`. A mesma mensagem reenviada depois de uma falha é salva uma vez. Limite: 10 por hora por pessoa, 1.000 letras.
- Vai junto só o necessário para achar o erro: navegador e tamanho da tela, ou versão do app, Android e modelo do celular.
- O painel mostra quem mandou, com botão de WhatsApp e "Marcar como resolvida".

## Avisos no aparelho

- "Loja nova esperando" e "Mensagem recebida" são ligados separadamente e valem por navegador (`admin_save_push`, `public/admin-sw.js`). No iPhone, só com a página na Tela de Início.
- O banco grava o aviso em `private.admin_alerts` na mesma transação do cadastro ou da mensagem. A tela ou o app chamam `admin-alerts`, que reserva cada aviso uma vez, envia e devolve só contagens. Usa as chaves `WEB_PUSH_*` que já existem.
- Sem a função publicada, o painel funciona igual; só não toca aviso.

## Implantação

Mexe em produção: só com autorização.

1. Migration `20261231120000_platform_admin.sql`.
2. O `insert` do administrador acima.
3. `npx supabase functions deploy admin-alerts --workdir .` (com verificação de JWT, o padrão).
4. Site (merge). Ele também funciona antes da migration: sem `get_my_access`, toda loja conta como ativa.
5. App do motoboy 1.0.18. O app antigo continua funcionando, só não tem o item novo no menu.

Entre os passos 1 e 4, uma loja que se cadastrar pelo site antigo vê um erro ao abrir o painel; com o site novo no ar, ela cai na tela de espera. Vale fazer os dois em seguida.

**Voltar atrás:** para liberar tudo sem desfazer a migration, `update public.restaurants set is_active = true` nas lojas necessárias, com o `status` correspondente em `private.store_accounts`.

## Riscos

- As três funções de vínculo valem para todas as leituras da loja: cada política passa a ler também `restaurants` pela chave primária.
- `admin_overview` lê todas as lojas de uma vez, a cada 60 s com a tela aberta. Há índices novos em `delivery_attempts (reported_at)` e `orders (restaurant_id, created_at)`; com centenas de lojas vale medir.
- O custo estimado usa R$ 0,44 por entrega (estudo de 2026-12-08), não a fatura real.
