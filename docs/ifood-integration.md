# Pedidos do iFood (módulo Logistics)

**Fase 1: receber.** Os pedidos de **entrega própria** que a loja aceita no iFood entram sozinhos em "Aguardando despacho", com a etiqueta **iFood**. Daí em diante seguem como qualquer pedido: rota, motoboy, entrega.

A loja continua aceitando o pedido no gestor do iFood, como hoje. O RpmDelivery só cuida da entrega: ele **não** é o sistema de pedidos (PDV) da loja.

## Como funciona

```
painel (a cada 30 s, com o JWT do usuário) ──▶ Edge Function ifood-sync
   claim_ifood_poll (service_role): no máximo uma leitura a cada 29 s por loja, mesmo com vários painéis abertos
   token do iFood (client_credentials, guardado enquanto a função estiver de pé, ~6 h)
   GET  /events/v1.0/events:polling?excludeHeartbeat=true  (x-polling-merchants: a loja do iFood)
   para cada pedido novo: GET /logistics/v1.0/orders/{id} → import_order (origem IFOOD, como o usuário)
   pedido cancelado no iFood: cancel_order se ainda está esperando
   POST /events/v1.0/events/acknowledgment
```

- **Uma cópia só:** o código do pedido no RpmDelivery é o id do iFood. Evento repetido ou dois painéis ao mesmo tempo nunca criam outro pedido.
- **Cliente:** o iFood mascara o telefone (0800 + código). Ele vai em "contato do app" (`customer_contact`), **nunca** como celular. O RpmDelivery não manda WhatsApp nem link para cliente do iFood: os termos do iFood proíbem contato fora da plataforma, e o cliente acompanha pelo app do iFood.
- **O que entra:** pedidos `DELIVERY` com `deliveredBy: MERCHANT`. Retirada no balcão e pedidos levados pelos entregadores do iFood ficam de fora.
- **Endereço:** rua e número, complemento, bairro, referência e o ponto no mapa que o iFood manda.
- **Nº do pedido:** o número do iFood (#4468), o mesmo que a loja vê no gestor.
- **Observações:** o ponto de referência do endereço ("Ref.: perto da praça") e depois as observações do cliente.
- **Pagamento:** se nada falta pagar, "Pago". Se falta, dinheiro (com troco), cartão ou Pix. Qualquer outra situação fica "não informado", sem chute.
- **Prazo:** o horário de entrega que o iFood promete, se ficar entre 1 e 240 minutos. Senão vale o prazo padrão da loja.
- **Avisos no painel:**
  - "pedido do iFood não entrou": por exemplo, um endereço que o banco recusa. A loja confere no gestor e cadastra à mão.
  - "o iFood cancelou um pedido que já está em rota". A loja avisa o motoboy.
  - No menu da loja, "Pedidos do iFood" mostra a última leitura.
- **Falhas do iFood:** 401, 429, 5xx ou rede fora do ar não confirmam os eventos do pedido. Ele volta na próxima leitura.
- **Sem dados pessoais nos registros:** a função devolve só contagens.

## Impressora ligada ao mesmo tempo

O gestor do iFood continua imprimindo cada pedido. Sem cuidado, o mesmo pedido entraria duas vezes: pela impressora (origem PRINTER, com o número do cupom) e pelo iFood direto (origem IFOOD, com o id do iFood).

Enquanto a ligação com o iFood responde, o painel separa os cupons assim (`features/operations/live/printed-ifood.ts`):

- **Cupom com contato do app e sem celular, cujo número é de um pedido do iFood que já está no quadro:** é o mesmo pedido. Sai da fila da impressora sem ser salvo.
- **Cupom assim cujo pedido do iFood ainda não chegou:** a impressora foi mais rápida. Ele espera até 90 s, escondido e sem ser salvo sozinho. Se o iFood trouxer o pedido nesse tempo, o cupom some. Se não trouxer, o cupom aparece para conferir, como qualquer outro, e nenhum pedido se perde.
- **Cupom com o celular do cliente** (site da loja, balcão): nunca é segurado.
- **Loja sem iFood direto, ou com a ligação falhando:** a impressora funciona como antes.

No menu da loja, com a impressora e o iFood ligados, aparece: "Cupons do iFood não entram pela impressora: o pedido já chega direto do iFood".

## Qual loja do RpmDelivery é qual loja do iFood

Quem liga as duas é **o operador da plataforma**, no segredo `IFOOD_MERCHANTS`, nunca a própria loja. Com um app centralizado, as credenciais do RpmDelivery leem os pedidos de **todas** as lojas que autorizaram o app. Se uma loja pudesse digitar o id de outra, veria os clientes da outra.

Formato: `idDaLojaNoRpm:idDaLojaNoIfood`, separados por vírgula. Os dois são UUIDs:
- o do iFood é o **Merchant UUID**, mostrado no portal em "Pedidos de teste" (não o Merchant ID numérico);
- o do RpmDelivery é o `id` da loja em `restaurants`.

Uma loja sem vínculo pergunta uma vez ao abrir o painel, recebe `linked: false` e não pergunta mais.

## Configurar (feito por você)

1. No portal do iFood, em **Meus aplicativos → Teste (C) → Credenciais**, copie `clientId` e `clientSecret`. Nunca os coloque em arquivo, PR ou chat.
2. Guarde no Supabase, na pasta do projeto:

   ```bash
   npx supabase secrets set --workdir . IFOOD_CLIENT_ID=... IFOOD_CLIENT_SECRET=... IFOOD_MERCHANTS=<id-da-loja-no-rpm>:<merchant-uuid-do-ifood>
   ```

3. Aplique a migration `20261210120000_ifood_intake.sql` (com autorização).
4. Publique a função: `npx supabase functions deploy ifood-sync --workdir .` (com autorização).
5. Faça o deploy do site, que agora chama a função.
6. Teste: no portal, **Pedidos de teste → Gerar pedido de teste**; aceite no gestor, se ele pedir; abra o painel. Em até 30 s o pedido aparece com a etiqueta iFood. Os eventos recebidos ficam em **Meus aplicativos → Teste (C) → Logs de Eventos**.

## Fase 2: o andamento da entrega volta para o iFood

Migration `20261211120000_ifood_status.sql`. O iFood acompanha a entrega própria por chamadas numa ordem fixa:

| Passo | Chamada | Quando o RpmDelivery manda |
|---|---|---|
| 1 | `assignDriver` (nome, celular e veículo do motoboy) | o motoboy desliza **Iniciar rota** |
| 2 | `goingToOrigin` | logo depois do 1 |
| 3 | `arrivedAtOrigin` | logo depois do 2 (o motoboy está na loja) |
| 4 | `dispatch` | logo depois do 3: saiu para entregar |
| 5 | `arrivedAtDestination` | o motoboy registra a parada na porta do cliente (entregue ou não) |

- **Por que tudo na saída:** o iFood **não tem como trocar o motoboy** de um pedido; um segundo `assignDriver` responde 409. Antes de **Iniciar rota**, a loja ainda pode desfazer a liberação ou trocar o motoboy, então avisar antes poderia mostrar ao cliente o motoboy errado. Na saída, a rota está fechada e o motoboy está na loja.
- **Fila no banco** (`private.ifood_order_actions`): os passos são gravados na mesma transação da rota, uma linha por pedido e passo. Nenhum passo se repete, e o passo seguinte só sai depois que o iFood aceitou o anterior.
- **Quem envia:** a mesma Edge Function `ifood-sync`, a cada 30 s com o painel aberto. Cada rodada manda os passos em ordem: a saída chega ao iFood em até cerca de 30 s.
- **Respostas:**
  - 2xx ou 409 (o iFood já tinha): feito.
  - 429, 5xx ou rede fora do ar: tenta de novo na próxima leitura, até 5 vezes.
  - 400, 404 ou 422: desiste. Os passos seguintes daquele pedido também desistem, porque o iFood recusaria fora de ordem. O painel avisa: "O iFood não aceitou um aviso de andamento da entrega. Confira o pedido no gestor do iFood."
- **Prazo:** um passo parado há mais de 6 horas é descartado (`EXPIRED`).
- **Dados do motoboy:** o celular sai do cadastro dele, no formato DDD + número (`11912340071`). Ninguém lê a fila pela API. A política de privacidade (`/privacidade`) diz que nome e celular do motoboy vão para o iFood em pedidos do iFood.

## Ainda não verificado

- **Envio real dos passos ao iFood:** testado contra a documentação, com testes de unidade e de banco. A primeira rota de verdade com um pedido de teste vai confirmar.
- **Pedido ainda não confirmado no gestor:** se a loja não aceitou o pedido no gestor do iFood, o `assignDriver` pode ser recusado. O painel avisa.

## Próximas fases

1. **Código de entrega** (`DELIVERY_DROP_CODE_REQUESTED`, obrigatório quando o iFood pede): um campo no app do motoboy antes de "Entregue", com nova tentativa no erro 422. Exige uma versão nova do app.
2. **Homologação:** chamado "Solicitação de Homologação - Logistics API" e sessão ao vivo com o iFood.
3. **Vínculo de lojas** sem o operador editar o segredo, quando houver mais de uma loja real.
