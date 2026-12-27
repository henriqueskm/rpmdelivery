# Integrações: a base comum

Cardápio Web, Saipos e Suitable (Open Delivery Logístico) e Anota AI chegam ao RpmDelivery pela mesma base. Cada integração fica na **própria pasta** e nas **próprias Edge Functions**; nenhuma mexe no código de pedidos, rotas ou iFood. O iFood continua como está ([ifood-integration.md](ifood-integration.md)) e só aparece na tela Integrações. Cardápio Web: [cardapio-web.md](cardapio-web.md). Anota AI: [anota-ai.md](anota-ai.md).

Migration: `20261225120000_store_integrations.sql` (aditiva). Testes: `tests/sql/delivery-core/integrations-contracts.sql`, `tests/unit/integrations.test.ts`, `tests/e2e/integrations.spec.ts`.

## O que existe

| Peça | Onde | Para quê |
|---|---|---|
| Origem do pedido | `orders.source`, `orders.source_app`, `orders.external_id`, `orders.integration_id` | De onde veio, o código lá e qual vínculo trouxe. Cardápio Web → `CARDAPIO_WEB`; Anota AI → `ANOTA_AI`; Saipos e Suitable → `OPEN_DELIVERY` com `source_app` "Saipos"/"Suitable". |
| Vínculo loja↔conta | `public.store_integrations` | Uma linha por loja e sistema. Uma conta externa fica ligada a **uma** loja por vez. Estados: `PENDING`, `ACTIVE`, `PAUSED`, `DISCONNECTED`. |
| Segredos do vínculo | `private.store_integration_secrets` | Tokens OAuth, client secret, token da loja. Só as funções (service_role) leem. Apagados ao desligar. |
| Registro de eventos | `private.integration_events` | Entrada e saída, sem dados pessoais (tipo, ids, status, erro curto). Guarda 30 dias. O id do evento do sistema torna o reenvio um duplicado. |
| Fila de andamento | `private.integration_order_actions` | O andamento da entrega dos pedidos de uma integração, gravado pela própria rota. |
| Tela Integrações | `/integracoes`, `features/integrations/` | Uma linha por sistema, que abre com um clique, no menu da loja. |

## Funções do banco (service_role, para as Edge Functions)

- `integration_connect(p_user_id, p_restaurant_id, p_provider, p_external_account_id, p_external_account_name?, p_settings?, p_secret?, p_inbound_client_id?, p_status='ACTIVE')` → id do vínculo. `p_user_id` precisa ser dono ou gerente ativo da loja (a função identifica pelo JWT ou pelo `state` do OAuth). `RPM_INTEGRATION_TAKEN` se a conta já está em outra loja. Ligar de novo atualiza o mesmo vínculo.
- `integration_find(p_provider, p_external_account_id?, p_inbound_client_id?)` → `{integrationId, restaurantId, provider, status, externalAccountId, settings, actorId}` ou null. `p_inbound_client_id`: o client id que **nós** emitimos para o vínculo (Open Delivery chama com ele).
- `integration_get_secret(id)` / `integration_set_secret(id, jsonb)`: ler e trocar o segredo (token renovado).
- `integration_log_event(p_provider, p_direction, p_event_type, p_status, p_integration_id?, p_external_event_id?, p_external_order_id?, p_order_id?, p_http_status?, p_error?)` → o status **anterior** do evento (null = novo). Webhook: grave `RECEIVED`; se voltar `PROCESSED`, `IGNORED` ou `ATTENTION`, é reenvio: responda 200 na hora. Senão trate e grave o resultado.
- `integration_import_order(p_integration_id, p_order jsonb)`: o `import_order` de sempre, como o dono da loja, com a origem do sistema e o `integration_id`. `p_order` usa os nomes de `import_order` (`p_external_id`, `p_customer_name`, `p_customer_phone`, `p_delivery_address`, `p_latitude`, `p_items`, ...); `p_source` é ignorado. `RPM_INTEGRATION_OFF` se o vínculo não está `ACTIVE`.
- `integration_cancel_order(p_integration_id, p_external_id, p_source_app?)` → `CANCELLED` (estava esperando, ou já estava cancelado), `ON_ROUTE` (já saiu: nada muda e a loja é avisada no painel e na tela Integrações) ou `NOT_FOUND`. Um cancelamento vindo do sistema não volta para ele na fila.
- `claim_integration_actions(p_provider, p_user_id, p_restaurant_id?, p_route_id?)` e `complete_integration_action(p_action_id, 'SENT'|'SKIPPED'|'RETRY'|'FAILED', p_error?)`: a fila, abaixo.
- `integration_route_providers(p_user_id, p_route_id)`: quais sistemas têm passo esperando na rota (usada pelo `dispatch-notifications`).

Para a loja (authenticated): `get_store_integrations`, `set_store_integration_paused`, `disconnect_store_integration` (dono ou gerente).

## A fila de andamento

Gravada na transação da própria rota, só para pedidos trazidos por um vínculo `ACTIVE` com `settings.statusSync` diferente de `false`:

| Passo | Ação | Quando |
|---|---|---|
| 1 | `COURIER_ASSIGNED` (com `courier: {id, name, phone}`) | o motoboy desliza **Iniciar rota** |
| 2 | `DISPATCHED` | logo depois do 1 |
| 3 | `ARRIVED` | chegou na porta (GPS a 100 m ou "Cheguei") |
| 4 | `DELIVERED` ou `NOT_DELIVERED` | o motoboy registrou a parada |
| 9 | `CANCELLED` | a loja cancelou no RpmDelivery |

Uma linha por entrega, rota e ação: uma segunda rota do mesmo pedido (depois de uma tentativa que falhou) grava o motoboy e a saída de novo. Um passo só sai depois que os anteriores da mesma entrega foram enviados ou abandonados; um passo abandonado não segura os seguintes. Reserva de 2 minutos, até 5 tentativas, descartado depois de 6 horas.

### A função de saída de cada sistema

Cada sistema tem **uma** função de saída, com nome fixo (`_shared/integrations/outbox.ts`, `OUTBOX_FUNCTIONS`):

| Sistema | Função |
|---|---|
| Cardápio Web | `cardapio-web-outbox` |
| Saipos e Suitable | `open-delivery-outbox` |
| Anota AI | `anota-ai-outbox` |

Ela recebe `POST {routeId}` ou `POST {restaurantId}` com o JWT do usuário (deploy **com** verificação de JWT), lê o usuário em `/auth/v1/user` e chama `drainOutbox(provider, {userId, routeId, restaurantId}, service, send)`, onde `send` traduz cada ação para a API do sistema e responde `SENT`, `SKIPPED` (nada a dizer), `RETRY` ou `FAILED`. Quem chama:

- **`dispatch-notifications`** (o app do motoboy: ao iniciar a rota, depois de cada parada e a cada 30 s na rua), com `{routeId}`, só para os sistemas com passo esperando naquela rota. Uma função ainda não publicada (404) é ignorada.
- **O painel da loja**, a cada minuto enquanto visível, com `{restaurantId}`, para cada vínculo ativo (`features/operations/live/use-integrations-sync.ts`), e também 1,5 s depois de um pedido de integração mudar no quadro (`integrationOrdersKey`). Cobre o que a loja faz pelo painel, como cancelar: o aviso sai na hora, sem esperar o minuto.

## Webhook de entrada (modelo)

```ts
import { findLink, logEvent, alreadyHandled, importOrder, cancelOrder } from "../_shared/integrations/link.ts";

const link = await findLink(service, "CARDAPIO_WEB", { accountId: merchantId });
if (!link) return reply(200); // conta de outra loja ou desligada: nada a fazer
const previous = await logEvent(service, { provider: "CARDAPIO_WEB", direction: "IN", eventType, status: "RECEIVED",
  integrationId: link.integrationId, externalEventId: eventId, externalOrderId: orderId });
if (alreadyHandled(previous)) return reply(200);
// ... buscar o pedido, importOrder(service, link.integrationId, order) ...
await logEvent(service, { ...mesmoEvento, status: "PROCESSED", orderId });
```

Sem dados pessoais nos registros e nas respostas: só ids, tipos e contagens.

## Tela Integrações

`features/integrations/providers/<sistema>.tsx` é o cartão de cada sistema, e **cada integração mexe só no seu arquivo**:

- `available: true` quando as funções do sistema existirem (antes disso o cartão diz "Em breve");
- `Connect`: como a loja liga (botão do OAuth, formulário do Merchant ID, credenciais geradas). Aparece para dono ou gerente enquanto não está ligado;
- `Details`: o que o cartão mostra depois de ligado;
- `mark`: as duas letras do quadradinho (não usamos o logo de outra marca sem autorização).

Cada sistema é uma linha fechada, com nome, o que está acontecendo e se está ligado (`service-card.tsx`). Um clique abre.
O conteúdo continua montado com a linha fechada, para não perder o que foi digitado nem a credencial mostrada uma vez só.
O cartão abre sozinho quando espera algo da loja: `callAttention()` (volta do Cardápio Web, credenciais ainda não coladas),
autorização pela metade ou WhatsApp desconectado.

Pausar, ligar de novo e desligar (perguntando antes) são da própria tela.

## Ordem de deploy

1. Migration `20261225120000_store_integrations.sql` (com autorização).
2. `dispatch-notifications` (avisa as funções de saída; sem integração ligada não faz nada).
3. Site (tela Integrações, menu, painel).

Sem a migration, o painel e a tela só não mostram nada das integrações novas; o iFood segue igual.

## Migrations das integrações

Cada integração cria as suas com data **depois** de `20261225120000`, sem redefinir `import_order` nem as funções acima. Precisando mudar a base, combine com a conversa da base comum (Cardápio Web).
