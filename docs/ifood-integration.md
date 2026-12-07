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
- **429 (chamadas demais):** a função para de chamar o iFood pelo tempo do cabeçalho `Retry-After` (segundos ou data). Sem ele, espera 30 s, e a espera dobra a cada 429 seguido, até 5 min (`backoffMs` em `_shared/ifood.ts`). Durante a espera, as chamadas respondem 429 sem sair para o iFood, e os passos de andamento não são retirados da fila, então nenhuma das tentativas deles é gasta. A espera vale para cada instância da função; outra instância descobre o 429 na primeira chamada dela.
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
| 5 | `arrivedAtDestination` | o motoboy chega na porta do cliente: GPS a 100 m ou o deslizar "Deslize ao chegar no cliente" no app (migration `20261222120100`); sem isso, quando ele registra a parada (entregue ou não) |

- **Por que tudo na saída:** o iFood **não tem como trocar o motoboy** de um pedido; um segundo `assignDriver` responde 409. Antes de **Iniciar rota**, a loja ainda pode desfazer a liberação ou trocar o motoboy, então avisar antes poderia mostrar ao cliente o motoboy errado. Na saída, a rota está fechada e o motoboy está na loja.
- **Fila no banco** (`private.ifood_order_actions`): os passos são gravados na mesma transação da rota, uma linha por pedido e passo. Nenhum passo se repete, e o passo seguinte só sai depois que o iFood aceitou o anterior.
- **Quem envia** (migration `20261213120000`): três caminhos, todos da mesma fila, então nenhum passo sai duas vezes.
  - **O app do motoboy:** pela `dispatch-notifications`, que ele já chama ao iniciar a rota, depois de cada parada e a cada 30 s em rota. Usa `claim_ifood_route_actions` e manda só os pedidos daquela rota. É o caminho principal: a saída chega ao iFood em segundos, **mesmo com o painel fechado**.
  - **O painel:** pela `ifood-sync`, a cada 30 s enquanto está visível, com todos os pedidos da loja.
  - **A função do código:** antes do "chegou no cliente", manda os passos 1–4 que ainda estiverem na fila.
  - No teste do pedido 7160, com o painel fechado, a saída chegou ao iFood 4 minutos depois. Foi isso que levou a mudança.
- **Logs:** quando o iFood recusa uma chamada, as funções registram no log do Supabase o status e o começo da mensagem do iFood. O código de entrega aparece como `****`.
- **Respostas:**
  - 2xx ou 409 (o iFood já tinha): feito.
  - 429, 5xx ou rede fora do ar: tenta de novo na próxima leitura, até 5 vezes.
  - 400, 404 ou 422: desiste. Os passos seguintes daquele pedido também desistem, porque o iFood recusaria fora de ordem. O painel avisa: "O iFood não aceitou um aviso de andamento da entrega. Confira o pedido no gestor do iFood."
- **Prazo:** um passo parado há mais de 6 horas é descartado (`EXPIRED`).
- **Dados do motoboy:** o celular sai do cadastro dele, no formato DDD + número (`11912340071`). Ninguém lê a fila pela API. A política de privacidade (`/privacidade`) diz que nome e celular do motoboy vão para o iFood em pedidos do iFood.

## Fase 3: o código de entrega

Migration `20261212120000_ifood_delivery_code.sql`, Edge Function nova `ifood-delivery-code` e uma versão nova do app do motoboy.

Quando o pedido exige, o iFood manda o evento `DELIVERY_DROP_CODE_REQUESTED` (`DDCR`). O cliente lê 4 números no app do iFood e o motoboy digita. Sem isso o pedido fica "entrega pendente" no iFood.

```
painel (a cada 30 s) ──▶ ifood-sync: DDCR → mark_ifood_code_requested (private.ifood_delivery_codes)
app do motoboy ──▶ get_courier_route: a parada traz codeRequired
motoboy toca "Digitar código de entrega", digita e confirma ──▶ Edge Function ifood-delivery-code (JWT do motoboy)
   begin_ifood_delivery_code: é o motoboy da rota em andamento, é a parada atual, o iFood pediu código
   POST arrivedAtDestination (se ainda não foi; o passo 5 fica SENT e o ifood-sync não manda de novo)
   POST verifyDeliveryCode {"code":"9999"}
   aceito → complete_delivery como o motoboy (a parada fica Entregue, como no deslize)
```

- **No app:** na parada que pede código, o botão verde **"Digitar código de entrega"** fica no lugar do deslize "Entregue", do mesmo tamanho. "Não consegui entregar" continua onde estava. Pedidos sem código seguem iguais.
- **O card:** abre no meio da tela, com o fundo escurecido (não sobe de baixo: a lista da rota já usa esse gesto). Título "Código de entrega do iFood", 4 quadrados grandes, teclado numérico abrindo sozinho, **Confirmar** e **Cancelar**. Voltar ou tocar fora não fecha: só Cancelar.
- **Código errado** (`{"success":false}` ou 422): o card continua aberto, apaga os números e diz "Código não confere. Peça de novo ao cliente."
- **Sem internet ou iFood fora** (rede, 429, 5xx): mantém os números e diz para tocar em Confirmar de novo. Nada foi marcado.
- **Passos 1 a 4 ainda na fila** (o painel ainda não mandou a saída ao iFood): a função não manda a chegada fora de ordem e pede para tentar de novo em instantes.
- **10 códigos errados** na mesma parada: a parada recusa novas tentativas (um código de 4 números não pode ser chutado). O motoboy fala com a loja ou usa "Não consegui entregar".
- **Resposta perdida:** o código aceito fica registrado antes de marcar a entrega. Repetir só conclui a entrega, com o mesmo pedido de "Entregue" (nunca duas vezes).
- **Distância:** o código prova que o motoboy estava na porta, então a entrega é aceita mesmo com o GPS longe do pino; a loja continua vendo a distância.
- **Privacidade:** o código não é gravado nem registrado em log. O motoboy continua sem ver telefone ou contato do cliente. A tabela `private.ifood_delivery_codes` e as funções novas não são acessíveis pela API (só as Edge Functions, com `service_role`).
- **App antigo:** sem a versão nova, o motoboy continua vendo "Entregue". O banco não bloqueia: o pedido ficaria pendente no iFood como antes, até o motoboy atualizar o app.

### Publicar a fase 3 (feito por você)

1. Aplique a migration `20261212120000_ifood_delivery_code.sql` (com autorização).
2. Publique as duas funções, na pasta do projeto:

   ```bash
   npx supabase functions deploy ifood-sync --workdir .
   npx supabase functions deploy ifood-delivery-code --workdir .
   ```

3. Gere e publique a versão nova do app do motoboy.
4. Teste com um pedido de teste que peça código: inicie a rota, espere a parada mostrar "Digitar código de entrega", digite um código errado e depois o certo.

## Webhook: o pedido chega na hora

A leitura a cada 30 s só acontece com o painel aberto **e visível**. Com o webhook, o próprio iFood chama o RpmDelivery quando o pedido muda, e o pedido entra em segundos, mesmo com o painel fechado.

```
iFood (um POST por evento, X-IFood-Signature) ──▶ Edge Function ifood-webhook (sem JWT do Supabase)
   confere a assinatura: HMAC-SHA256 do corpo com o client secret do app; errada → 401
   evento de uma loja do IFOOD_MERCHANTS → ifood_webhook_actor: o dono ativo da loja (ou gerente)
   o mesmo caminho da leitura (ifood-intake): pedido novo, cancelamento, pedido de código
      ifood_import_order / ifood_cancel_order (service_role, em nome do dono) → import_order / cancel_order
   202 feito; 503 algo para tentar de novo (o iFood reenvia por até 15 min)
iFood KEEPALIVE a cada 30 s (presença) ──▶ 202 na hora (sem log)
```

Referência: developer.ifood.com.br → Events → Webhook (Conceitos, Validação de assinatura, Presença), lida em 02/12/2026.

- **Presença (KEEPALIVE):** com o webhook ligado, o iFood decide se as lojas aparecem **online** pelo KEEPALIVE: só **202** mantém online; outro código ou demora acima de 5 s deixa offline. No modo "por aplicativo" (padrão do portal) o 202 vale para todas as lojas. No modo "por merchant" a resposta lista as lojas do `IFOOD_MERCHANTS` que o iFood perguntou. Presença por webhook e por leitura não valem juntas: com o webhook, a loja fica online enquanto a função responder, mesmo com o painel fechado (antes, só com a leitura ativa). O iFood ainda exige horário de funcionamento e cardápio para receber pedidos.
- **Avisos do iFood:** falhas geram e-mails (diário, alerta crítico a cada 4 h) e o iFood desliga o webhook depois de 72 h sem correção.
- **Leitura de 30 s continua:** fica de reserva. As duas chegam ao mesmo pedido pelo id do iFood, então nada entra duas vezes.
- **Em nome do dono:** o pedido do webhook fica como criado pelo dono da loja (`created_by`), porque não há usuário logado. As regras são as mesmas do painel (`import_order`).
- **Nada pessoal no log:** só contagens.

### Ligar o webhook (feito por você)

1. Publicar a função **sem** a checagem de JWT (o iFood não manda JWT do Supabase; a assinatura é a checagem):
   `npx supabase functions deploy ifood-webhook --no-verify-jwt --workdir .`
2. Os segredos são os mesmos da leitura (`IFOOD_CLIENT_ID`, `IFOOD_CLIENT_SECRET`, `IFOOD_MERCHANTS`). Nada novo.
3. No portal do desenvolvedor do iFood: Meus Apps → o app → Webhook. Habilitar, cadastrar a URL
   `https://<projeto>.supabase.co/functions/v1/ifood-webhook` (presença "por aplicativo") e salvar.
   Só depois que a função publicada responde 202 ao KEEPALIVE; senão as lojas ficam offline no iFood.
4. Usar "Testar conexão" no portal, depois fazer um pedido de teste e conferir nos logs da função a linha `ifood-webhook {"events":1,...,"imported":1}`.
   `invalid signature` no log quer dizer client secret diferente do app cadastrado.

## Ainda não verificado

- **Webhook:** a assinatura segue a documentação (HMAC-SHA256 do corpo bruto em hexadecimal) e o exemplo assinado de lá passa nos testes. Falta o primeiro evento de verdade. Também não confirmamos se, com o webhook ligado, o iFood continua entregando os eventos na leitura de 30 s; os dois caminhos convivem sem duplicar.

- **Envio real dos passos ao iFood:** testado contra a documentação, com testes de unidade e de banco. A primeira rota de verdade com um pedido de teste vai confirmar.
- **Pedido ainda não confirmado no gestor:** se a loja não aceitou o pedido no gestor do iFood, o `assignDriver` pode ser recusado. O painel avisa.
- **Quando o DDCR chega:** a fase 3 supõe que o iFood avisa o código **antes** do motoboy chegar (depois do `dispatch`). Se o iFood só mandar o DDCR depois do `arrivedAtDestination`, o motoboy já terá deslizado "Entregue" e o pedido fica pendente no iFood, como no pedido 4425. O primeiro teste real responde isso.
- **Resposta do `verifyDeliveryCode` (visto nos pedidos 9406 e 5303, 01/12):** o código certo volta **200 com corpo vazio**, e qualquer tentativa depois volta 422 `ORDER_ALREADY_CONFIRMED`. Os dois contam como aceito. Antes, o 200 vazio era lido como "sem resposta" e o 422 como "código errado", e o motoboy via erro com o código certo. Ainda não vimos a resposta de um código errado de verdade: 400 e os outros 422 seguem como "código errado".

## Próximas fases

1. **Homologação:** chamado "Solicitação de Homologação - Logistics API" e sessão ao vivo com o iFood.
2. **Vínculo de lojas** sem o operador editar o segredo, quando houver mais de uma loja real.
