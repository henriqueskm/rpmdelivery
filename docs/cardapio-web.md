# Integração com o Cardápio Web

Os pedidos de entrega que a loja aceita no Cardápio Web entram sozinhos em **Aguardando despacho**, e o andamento da entrega volta para o Cardápio Web (entregador, saída, entregue). A loja liga na tela **Integrações** do RpmDelivery, com a conta do proprietário no Cardápio Web. Usa a base comum ([integrations.md](integrations.md)): vínculo em `store_integrations`, eventos em `integration_events`, fila de andamento em `integration_order_actions`.

Referência: docs.cardapioweb.com (Autenticação → OAuth; CW App Store → Instalação e autorização; Webhooks → Visão geral e Eventos; API de Pedidos; API de Entregadores), lida em 08/12/2026.

## Peças

| Peça | O que faz |
| --- | --- |
| `supabase/migrations/20261226130000_cardapio_web.sql` | Tentativas de conexão (state e verifier do PKCE, 10 min, uso único) e a escolha do entregador do Cardápio Web para cada motoboy. Só tabelas e funções novas `cardapio_web_*`. |
| `cardapio-web-oauth` (sem JWT) | `POST { restaurantId }` com o JWT do dono ou gerente: devolve o endereço de autorização do Cardápio Web. `GET ?code&state`: volta do Cardápio Web, troca o código pelo token, lê a loja (`identity/context`) e guarda com a tentativa. Manda o navegador para `/integracoes?cardapio-web=confirmar&conexao=…` (ou `=erro&motivo=…`). `POST { confirm }` com o JWT: a tela confirma na hora e só então a loja é ligada, e só para o mesmo usuário que começou. Assim um link de autorização começado por outra pessoa nunca liga a loja do dono no Cardápio Web a outra loja do RpmDelivery. |
| `cardapio-web-webhook` (sem JWT) | Recebe os eventos de pedido (`X-Webhook-Token`). Busca o pedido na API e traz só entrega feita pela loja. Cancela pedido ainda aguardando. |
| `cardapio-web-outbox` (com JWT) | Manda o andamento: `COURIER_ASSIGNED` → `PUT /orders/{id}/driver`; `DISPATCHED` → `POST /dispatch` (marca `prepared` antes se o pedido ainda estiver só confirmado); `DELIVERED` → `POST /delivered`. Chegada, não entregue e cancelamento não têm equivalente lá (pulados). |
| `cardapio-web-drivers` (com JWT) | Lista os entregadores ativos da loja no Cardápio Web para o dono escolher, na tela Integrações. |
| `supabase/functions/_shared/cardapio-web/` | Código comum das quatro (puro e testado em `tests/unit/cardapio-web.test.ts`). |
| `features/integrations/cardapio-web/` e `providers/cardapio-web.tsx` | O cartão: Conectar, aviso de volta, entregadores. |

## Regras

- **Quais pedidos entram:** `order_type = delivery`, `delivered_by` da loja (ou vazio), quando a loja **aceita** (`confirmed`) ou marca pronto (`ready`). Retirada, consumo no local e entrega da plataforma (iFood, 99, Keeta…) ficam de fora. Agendado entra quando o Cardápio Web avisar que começou o preparo.
- **iFood pelo Cardápio Web:** entra com origem "iFood (CW)", sem o celular do cliente (regra do iFood). Se a loja já recebe o iFood direto pelo RpmDelivery (`IFOOD_MERCHANTS`), o pedido iFood que chega pelo Cardápio Web é ignorado, para não entrar duas vezes.
- **Ponto no mapa:** vem do Cardápio Web quando ele manda `latitude`/`longitude` (pedido do cardápio digital). Pedido lançado no balcão do Cardápio Web chega sem ponto: o webhook procura o endereço no Mapbox (Geocoding v6, rua, número, bairro, cidade, UF e CEP cada um no seu campo) e só guarda o ponto quando o Mapbox acha **aquele número** (`match_code.address_number = matched`, não estimado entre dois), na mesma rua e cidade, com confiança que não seja `low`. Sem certeza, sem `MAPBOX_ACCESS_TOKEN`, ou com o Mapbox lento (a busca tem até 1,5 s e nunca passa de 4 s desde a chegada do evento), o pedido entra sem ponto e a loja marca no mapa, como antes. Código em `supabase/functions/_shared/geocoding/mapbox.ts`.
- **Número do pedido:** `reference` = `display_id` (o número que a loja vê no Cardápio Web); `external_id` = id interno do Cardápio Web.
- **Pagamento na porta:** pago online ou já pago → pago; o que falta com uma forma só → dinheiro (com troco), maquininha ou Pix; misto ou desconhecido → não informado.
- **Cancelado lá:** pedido ainda aguardando é cancelado aqui. Se já saiu, nada muda e a loja vê o aviso "cancelou um pedido que já está em rota".
- **Entregador:** o Cardápio Web só aceita entregador cadastrado na loja dele (sem celular, sem criar pela API). O RpmDelivery usa a escolha da loja; sem escolha, liga sozinho quando há **um** entregador ativo com exatamente o mesmo nome (sem acento e caixa). Sem nenhum, o pedido sai sem entregador lá, e o resto do andamento segue.
- **Respostas ao webhook:** o Cardápio Web quer 200 em até 5 s, e um evento que nunca recebe 200 depois de 15 tentativas **pausa o webhook do app**. Então respondemos 200 sempre que tentar de novo não resolve: loja não ligada, pedido que não trazemos, pedido recusado pelo banco (a loja vê "não entrou no painel, cadastre à mão"). Respondemos 500 só quando a falha é passageira: Cardápio Web ou nosso banco fora do ar.
- **Token:** dura 2 h e é renovado sozinho, antes de vencer ou depois de um 401. Se o Cardápio Web recusar a renovação (app desinstalado, ou a loja autorizou de novo em outro lugar), a loja vê "não aceitou mais o acesso, desligue e conecte de novo".
- **Desligar no RpmDelivery** apaga o token salvo. O app continua instalado no Cardápio Web, e os eventos que chegarem são ignorados. Para tirar de vez, desinstale também no Cardápio Web (CW App Store → Instalados).
- **Impressora:** com o Cardápio Web ligado, o cupom do Cardápio Web que a impressora capturar ainda aparece na caixa da impressora. Não lance à mão (o cartão avisa).

## Ligar (feito pelo Henrique, depois do cadastro)

O cadastro do app é pelo portal CW Devs (https://cwdevs.onrender.com/apps, "Solicitar publicação"). O app RpmDelivery foi pedido em 08/12/2026 (privado, Logística, escopos `auth`, `orders` e `drivers`); a CW libera primeiro o Sandbox e mostra o `client_id` e o `webhook_token` no cartão do app. Depois do teste no Sandbox, o botão "Publicação Pronta para Produção" pede a produção, que tem credenciais próprias. Esses valores **não** vão para o chat nem para arquivos.

1. Aplicar a migration `20261226130000_cardapio_web.sql` (depois da `20261225120000` da base e da `20261226120000_open_delivery` da Saipos, se ela já estiver na main).
2. Guardar os segredos, digitando no terminal do PC:
   ```
   npx supabase secrets set CARDAPIO_WEB_CLIENT_ID=<client_id> CARDAPIO_WEB_WEBHOOK_TOKEN=<webhook_token> --workdir .
   ```
   Para testar no sandbox do Cardápio Web antes, inclua `CARDAPIO_WEB_ENV=sandbox` (e tire depois). `PUBLIC_SITE_URL` (já usado pelo WhatsApp) é para onde o dono volta depois de conectar; sem ele, `https://www.rpmdelivery.com.br`. `MAPBOX_ACCESS_TOKEN` (o mesmo da Vercel) liga a busca do ponto no mapa para pedido sem localização.
3. Publicar as funções:
   ```
   npx supabase functions deploy cardapio-web-oauth --no-verify-jwt --workdir .
   npx supabase functions deploy cardapio-web-webhook --no-verify-jwt --workdir .
   npx supabase functions deploy cardapio-web-outbox --workdir .
   npx supabase functions deploy cardapio-web-drivers --workdir .
   ```
4. Publicar o site (o cartão passa a mostrar "Conectar ao Cardápio Web").
5. Teste: Integrações → Conectar → autorizar com o proprietário → volta "Cardápio Web conectado" (logado no RpmDelivery com o mesmo usuário que clicou em Conectar). Fazer um pedido de entrega no cardápio da loja e aceitar no Cardápio Web: ele aparece em Aguardando despacho. Nos logs, `cardapio-web-webhook ORDER_CREATED IMPORTED`. Despachar e entregar pelo app do motoboy e conferir no Cardápio Web o status "saiu" e "entregue".

## Ainda não verificado

Tudo foi escrito pela documentação. Falta o primeiro uso real:
- se `estimated_time` vem em minutos;
- se o despacho é aceito direto de `confirmed` (se não, o outbox marca `prepared` antes e tenta de novo);
- se a renovação do token devolve um refresh token novo (o código aceita os dois jeitos);
- se um pedido agendado manda `confirmed` quando começa o preparo.
