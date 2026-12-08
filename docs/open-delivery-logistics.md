# Open Delivery Logístico (Saipos, depois Suitable)

O RpmDelivery entra como **empresa de entrega** ("Logistic Service") no padrão Open Delivery da Abrasel, versão 1.7.1. É o mesmo caminho que Foody, Machine e Mottu usam com a Saipos. A Suitable segue o mesmo padrão; muda o endereço para onde vão os eventos.

- Especificação: `github.com/Abrasel-Nacional/opendelivery`, arquivo `openapi.yaml`, partes `logisticOrder` e `logisticsWebhook`.
- Saipos: `saipos-api-logistica.readme.io` (introdução, guia prático, critérios de homologação, glossário, dúvidas frequentes).

## Como a loja liga

1. No painel, em **Integrações → Saipos**, a loja cola o **Merchant ID** que a Saipos mostra no cadastro de entregador e clica em **Gerar credenciais**. O painel mostra o **Client ID** e o **Client Secret** uma vez.
2. Na Saipos (Menu → Entregadores), a loja cadastra a RPM como entregador, cola o Client ID e o Client Secret e clica em **Validar integração**. A Saipos pede um token em `/oauth/token`.
3. Na Saipos, a loja escolhe quando chamar o entregador: ao entrar na cozinha (entregador padrão) ou ao escolher o entregador no pedido.

Credenciais são por loja, como o padrão pede: o token diz qual loja chama, e o mesmo segredo assina os eventos que voltam para ela. Gerar credenciais de novo invalida as antigas e os tokens já emitidos.

## O que o RpmDelivery recebe

Uma Edge Function `open-delivery`, publicada **sem** a checagem de JWT do Supabase (a Saipos não tem um). A base para a Saipos é `https://<projeto>.supabase.co/functions/v1/open-delivery`.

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
| Motoboy atribuído à rota | `ACCEPTED` com `deliveryPerson` e veículo |
| Troca de motoboy | `ACCEPTED` de novo e `PICKUP_ONGOING` com o novo (regra da Saipos) |
| Rota saiu ("Iniciar rota") | `ORDER_PICKED` e `DELIVERY_ONGOING` (Saipos põe em "Saiu para entrega") |
| Motoboy chegou ("Cheguei") | `ARRIVED_AT_CUSTOMER` |
| Entregue | `ORDER_DELIVERED` e `DELIVERY_FINISHED` (Saipos põe em "Finalizado") |
| Loja recusou antes de ter motoboy | `REJECTED` com motivo e mensagem |
| Loja cancelou depois, ou não entregou | `CANCELLED` com mensagem |

- Fila no banco, no molde de `private.ifood_order_actions`: o banco decide o que dizer na mesma transação da mudança, a função envia e grava o resultado. Um evento por pedido e tipo (exceto troca de motoboy).
- Resposta 2xx: enviado. 400/404 (a Saipos não conhece o pedido, por exemplo depois de um timeout dela): desiste. 408, 429 e 5xx: tenta de novo com espera crescente (15 s até 10 min), porque a Saipos avisa de 504 nos picos de almoço e jantar.
- Quem envia: a mesma função, a cada pedido recebido, e o painel aberto, como o iFood.

## Dependências da base comum (conversa do Cardápio Web)

- Vínculo loja↔conta por `(provider, merchant id externo)`.
- Registro de eventos de integração (entrada e saída, sem dados pessoais).
- Tela **Integrações** no menu da loja, onde entra o cartão da Saipos (e depois o da Suitable).

Esta peça não muda `import_order`, `orders_source_check`, rotas nem a matriz do Mapbox.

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
- A **Loja de Teste** mostra uma "URL base p/ requisições" própria do ambiente de teste. Os eventos vão para ela enquanto durar o teste (`OPEN_DELIVERY_SAIPOS_BASE_URL`); sem essa configuração, vão para a produção da Saipos.
- Cada módulo da Saipos tem homologação própria.
