# Open Delivery Logístico (Saipos, depois Suitable)

O RpmDelivery entra como **empresa de entrega** ("Logistic Service") no padrão Open Delivery da Abrasel, versão 1.7.1. É o mesmo caminho que Foody, Machine e Mottu usam com a Saipos. A Suitable segue o mesmo padrão; muda o endereço para onde vão os eventos.

- Especificação: `github.com/Abrasel-Nacional/opendelivery`, arquivo `openapi.yaml`, partes `logisticOrder` e `logisticsWebhook`.
- Saipos: `saipos-api-logistica.readme.io` (introdução, guia prático, critérios de homologação, glossário, dúvidas frequentes).

## Como a loja liga

Conferido na loja de teste da Saipos (12/2026): em **Menu → Entregadores → + (Incluir)**, marcando **Usar serviço de entrega**, a lista já mostra **"422 - RpmDelivery"**. Escolhido, a Saipos mostra o **Merchant ID** (um UUID) e pede **Client ID** e **Client Secret** ("Informado pelo serviço de entrega"), e grava em **Salvar**.

1. Na Saipos, a loja abre esse cadastro, escolhe RpmDelivery e copia o Merchant ID.
2. No RpmDelivery, em **Integrações → Saipos** (dono ou gerente), cola o Merchant ID e clica em **Gerar credenciais**. O cartão mostra o Client ID e o Client Secret **uma vez**.
3. Na Saipos, cola os dois e salva. A Saipos pede um token em `/oauth/token`.
4. Na Saipos, a loja escolhe quando chamar o entregador: ao entrar na cozinha (marcando **Entregador padrão**) ou ao escolher o entregador no pedido.

**Gerar novas credenciais** (no cartão, perguntando antes) invalida as antigas e os tokens já emitidos.

Credenciais são por loja, como o padrão pede: o token diz qual loja chama, e o mesmo segredo assina os eventos que voltam para ela. Gerar credenciais de novo invalida as antigas e os tokens já emitidos.

## O que o RpmDelivery recebe

Uma Edge Function `open-delivery`, publicada **sem** a checagem de JWT do Supabase (a Saipos não tem um). Cada sistema tem a sua base: `https://<projeto>.supabase.co/functions/v1/open-delivery/saipos` (e `/suitable`). É essa URL que vai em **Saipos Developer → Configuração → URL do Webhook**.

| Rota | O que faz |
| --- | --- |
| `POST /oauth/token` | `client_credentials` (form, JSON ou Basic). Devolve um token nosso de 1 h, assinado com `OPEN_DELIVERY_TOKEN_KEY`. Nada é gravado. |
| `POST /v1/logistics/delivery` | Pedido de entrega. Vira pedido no painel por `import_order`, origem `OPEN_DELIVERY`, app `Saipos`, código = `orderId`. Responde **202** `{ deliveryId, event: PENDING, completion }` em até 10 s. `deliveryId` é o id da entrega no RpmDelivery. |
| `POST /v1/logistics/cancel/{orderId}` | A loja cancelou na Saipos. Cancela a entrega se ainda não saiu; responde **202** `{ additionalCharges: false }` e manda o evento `CANCELLED`. |
| `GET /v1/logistics/delivery/{orderId}` | Situação da entrega e eventos enviados. |
| `POST /v1/logistics/readyForPickup/{orderId}` | Aviso "pedido pronto" (Saipos, desde 09/2025). Só registra. |

**Mesmo pedido de novo** (a Saipos não recebeu a resposta e tentou outra vez): responde o mesmo `deliveryId`, sem criar outro pedido. **Depois de uma recusa**, o padrão deixa pedir de novo o mesmo `orderId`; aí o pedido volta a esperar no painel.

**Tradução do pedido** (`supabase/functions/_shared/open-delivery.ts`, testado em `tests/unit/open-delivery.test.ts`):

- endereço: `street, number` (S/N fica só a rua), `complement`, bairro = `district`, ponto do mapa quando vem `latitude`/`longitude` (0,0 não conta);
- `Ref.:` do endereço, instruções de entrega e `specialInstructions` vão para as observações;
- nº do pedido = `orderDisplayId`; horário do pedido = `limitTimes.orderCreatedAt`; prazo = `deliveryLimit` (minutos desde o pedido de entrega) somado ao tempo que já passou desde o pedido;
- pagamento: `ONLINE` = pago; `OFFLINE` com um jeito só: dinheiro (troco para = valor + `change`), cartão (crédito, débito, VR/VA) ou Pix; misto ou desconhecido fica "não informado";
- celular válido do cliente da própria loja vai para `customer_phone` (rastreio e WhatsApp). 0800 com código, telefone fixo ou pedido de marketplace (`metadata.partnerData.orderPartnerName` = iFood, 99, Keeta…) só vai para o contato que a loja liga;
- itens: nome e quantidade, para conferir na porta.

## O que o RpmDelivery manda de volta

Um evento por mudança, assinado: `X-App-Id` (nome da empresa), `X-App-MerchantId` e `X-App-Signature` (HMAC-SHA256 em hex do corpo exato, com o Client Secret da loja). Saipos: `https://logistics-api.saipos.com/delivery-tracking/tracking-event-webhook`.

| No RpmDelivery | Evento |
| --- | --- |
| Pedido entrou no painel | `PENDING` (na resposta 202) |
| Motoboy iniciou a rota (`COURIER_ASSIGNED`) | `ACCEPTED` com `deliveryPerson` e veículo |
| Logo depois (`DISPATCHED`) | `DELIVERY_ONGOING` (Saipos põe em "Saiu para entrega") |
| Chegou na porta (`ARRIVED`) | `ARRIVED_AT_CUSTOMER` |
| Entregue (`DELIVERED`) | `DELIVERY_FINISHED` (Saipos põe em "Finalizado") |
| Não entregue (`NOT_DELIVERED`) | `RETURNING_TO_MERCHANT` com mensagem; se o pedido sair de novo, `ACCEPTED` e `DELIVERY_ONGOING` outra vez |
| Loja cancelou antes de o pedido sair (`CANCELLED`) | `REJECTED` (motivo `OTHER`) com mensagem |
| Loja cancelou depois de o pedido sair (`CANCELLED`) | `CANCELLED` com mensagem |

Cancelamento pedido pela própria Saipos não volta para ela. Se o pedido já saiu, a resposta é **422** e a loja é avisada no painel.

- A fila é a da base comum (`private.integration_order_actions`, veja [integrations.md](integrations.md)). Quem envia é a Edge Function `open-delivery-outbox` (com JWT), chamada pelo app do motoboy (via `dispatch-notifications`) e pelo painel aberto (a cada minuto e logo depois de a loja mudar um desses pedidos, como ao cancelar). O motoboy só é contado ao iniciar a rota, por isso `ACCEPTED` e `DELIVERY_ONGOING` saem juntos.
- De `ACCEPTED` em diante, todo evento leva o que o padrão exige: `vehicle` (moto com bag), `deliveryPrice` (R$ 0: o RpmDelivery não cobra por entrega), `eta` (`ONLINE`: retirada na hora do evento; chegada na promessa da loja enquanto ela estiver à frente, senão 20 min; na porta ou depois, a hora do evento) e `deliveryPerson` (o motoboy da rota). `PENDING`, `REJECTED` e `CANCELLED` vão sem eles. No primeiro teste com a Saipos (08/12/2026) os eventos sem esses campos voltaram 400.
- Resposta 2xx: enviado. 400/404 (a Saipos não conhece o pedido, por exemplo depois de um timeout dela, ou recusou o corpo): desiste, e o motivo que ela deu fica no erro do evento (até 200 caracteres). 408, 429 e 5xx: tenta de novo com espera crescente (15 s até 10 min), porque a Saipos avisa de 504 nos picos de almoço e jantar.
- Quem envia: a mesma função, a cada pedido recebido, e o painel aberto, como o iFood.

## O que usa da base comum

Vínculo (`integration_connect` com o Client ID em `inbound_client_id` e `{clientSecret}` como segredo; `integration_find` pelo Client ID), importação (`integration_import_order`), cancelamento (`integration_cancel_order`), registro de eventos e fila de andamento. A migration própria, `20261226120000_open_delivery.sql`, só acrescenta `open_delivery_order` (service_role): o pedido de um vínculo, com nº, nome do cliente, nome da loja, situação e se já saiu com motoboy.

Esta peça não muda `import_order`, `orders_source_check`, rotas, a matriz do Mapbox nem as funções da base.

## Publicação (com autorização)

1. Migrations `20261225120000_store_integrations.sql` (base) e `20261226120000_open_delivery.sql`.
2. Segredo `OPEN_DELIVERY_TOKEN_KEY` nas Edge Functions: texto aleatório de 32 caracteres ou mais (assina os tokens). Opcionais: `OPEN_DELIVERY_APP_ID` (padrão "RpmDelivery"), `OPEN_DELIVERY_SAIPOS_BASE_URL` (padrão `https://logistics-api.saipos.com`), `OPEN_DELIVERY_SUITABLE_BASE_URL` (quando a Suitable der).
3. Funções: `open-delivery` com `--no-verify-jwt`; `open-delivery-outbox` e `open-delivery-connect` com JWT.
4. No Saipos Developer, aba Configuração, **URL do Webhook** = `https://<projeto>.supabase.co/functions/v1/open-delivery/saipos`.
5. Site (cartão da Saipos na tela Integrações).

## Homologação da Saipos

Pedida pelo portal de parceiros da Saipos depois dos testes no sandbox. A Saipos manda um checklist; a resposta sai em até 5 dias úteis. As provas, uma por evento, podem usar o mesmo pedido:

1. `PENDING` ao pedir o entregador.
2. `ACCEPTED` ao atribuir o motoboy.
3. `DELIVERY_ONGOING`, com o pedido em "Saiu para entrega" no kanban.
4. `DELIVERY_FINISHED`, com o pedido em "Finalizado".
5. `REJECTED`, com o motivo aparecendo no pedido.
6. `CANCELLED`, com o motivo aparecendo no pedido.

## A confirmar no sandbox

- Se a Saipos manda `latitude`/`longitude` no endereço. Sem elas, o pedido entra para a loja conferir o endereço no mapa.
- Se a Saipos chama `/oauth/token` na mesma base das outras rotas (o padrão permite duas bases).
- Formato do `metadata` real (telefone, parceiro de origem).
- No Saipos Developer, aba **Configuração**, a "URL do Webhook" recebe as chamadas da Saipos para nós. Confirmar se a Saipos acrescenta as rotas do padrão (`/v1/logistics/delivery`, `/oauth/token`…) a essa URL ou chama a URL exata.
- A **Loja de Teste** (ID 101092) mostra "URL base p/ requisições" = `https://logistics-api.saipos.com/`, a mesma da produção.
- Cada módulo da Saipos tem homologação própria.
