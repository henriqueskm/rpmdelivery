# Avisos automáticos ao cliente — "saiu para entrega" e "está chegando"

Quando o motoboy toca **Iniciar rota**, cada cliente da rota recebe no WhatsApp que o pedido saiu para entrega, com o link de acompanhamento (textos do número da loja em [store-whatsapp.md](store-whatsapp.md); os da Meta são os modelos abaixo). Ninguém na loja precisa enviar nada, e o telefone do cliente nunca passa pelo motoboy.

Depois, quando o motoboy chega a **500 m** do endereço do cliente da vez, esse cliente recebe o aviso de que o pedido está chegando, também com o link. Uma vez por pedido, e só para pedidos com o endereço no mapa.

**No máximo duas mensagens por pedido.** Até a migration `20261209120000` havia também o "Você é o próximo" pelo WhatsApp, mas ele podia chegar 20 minutos antes do motoboy. Ele continua na página de acompanhamento e nas notificações do navegador. Mensagens dele que já estavam na fila ainda saem.

**De qual número sai:** a loja que ligou o próprio WhatsApp em Integrações envia pelo número dela ([store-whatsapp.md](store-whatsapp.md)). As outras continuam no número da plataforma, pela Meta, como descrito abaixo.

Para a simulação familiar usamos o **número de teste da Meta** (WhatsApp Cloud API): não exige cartão e envia para até 5 números verificados. Com restaurante real, o envio passa a ser pago por mensagem (confira a tabela oficial da Meta antes de precificar).

## Como funciona

```
start_route ──trigger──▶ delivery_notifications (TRACKING_LINK, com o telefone)
GPS a ≤ 500 m do próximo ─trigger▶ delivery_notifications (COURIER_NEARBY, uma vez por pedido)
                                   │
app chama dispatch-notifications ──┤ claim_route_notifications (service_role)
  (JWT do motoboy ou da loja)      │   └─ só o motoboy da rota ou membro da loja
                                   ▼
                     Meta Cloud API (rpm_pedido_saiu ou rpm_pedido_chegando)
                                   │
                     complete_notification: SENT | RETRY | FAILED
```

- **Fila no banco** (`delivery_notifications`): o início da rota enfileira um aviso por entrega, na mesma transação. Índice único por entrega, canal e tipo: retry, nova tentativa ou pedido que sai de novo nunca mandam a mensagem duas vezes.
- **Quem lê a fila:** só a loja (RLS existente). O motoboy não lê; as funções de envio só existem para `service_role`.
- **Edge Function `dispatch-notifications`:** recebe `{ routeId }` com o JWT do usuário, confere no banco se ele é o motoboy da rota ou membro da loja, reserva os avisos por 2 minutos (duas chamadas ao mesmo tempo não duplicam), envia e registra o resultado. Devolve só contagens, nunca telefone.
- **Falhas:** 429/5xx/rede → tenta de novo na próxima chamada; outros 4xx (número fora da lista de teste, modelo não aprovado) → FAILED. Depois de 3 tentativas, ou se o aviso tiver mais de 30 minutos ("saiu" atrasado não serve), vira FAILED. O "está chegando" tem limite menor: mais de 10 minutos (EXPIRED), ou a parada deixou de ser a próxima, por exemplo porque já foi entregue (NOT_NEXT). Erros guardam só o código e a mensagem da Meta, com qualquer telefone mascarado.
- **Sem configuração** (faltando token, número ou site), a função responde 503 e não mexe na fila.

## Configurar a Meta (feito por você, com a sua conta)

1. Em [developers.facebook.com](https://developers.facebook.com), crie um app com o caso de uso **WhatsApp** (conectar com clientes). A Meta cria uma conta de teste e um **número de teste**.
2. Em **WhatsApp → API Setup**: anote o **Phone number ID** e, em "To", adicione até 5 números da família; cada um confirma por código.
3. No **WhatsApp Manager → Modelos de mensagem**, crie:
   - Nome: `rpm_pedido_saiu` · Categoria: **Utilidade** · Idioma: **Português (BR)**
   - Corpo: `Seu pedido de {{1}} saiu para entrega. Acompanhe por aqui: {{2}}`
   - Exemplos: `Pizzaria Boa` e `https://seu-site/acompanhar/exemplo`
   - Aguarde a aprovação.
   - Segundo modelo: `rpm_pedido_chegando` · **Utilidade** · **Português (BR)**
   - Corpo: `Seu pedido de {{1}} está chegando! Vá recebê-lo na porta. Acompanhe: {{2}}`
   - Mesmos exemplos. Sem ele aprovado, o "está chegando" falha (FAILED) e o resto segue normal.
   - O modelo `rpm_voce_e_o_proximo` não é mais necessário.
4. Token: o da página API Setup expira em 24 h (serve para o primeiro teste). Para não expirar, crie um **usuário do sistema** nas configurações do negócio e gere um token com a permissão `whatsapp_business_messaging`.
5. Guarde no Supabase como segredos (você roda; nunca coloque esses valores em arquivo, PR ou chat):

   ```bash
   npx supabase secrets set --workdir . WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... PUBLIC_SITE_URL=https://...
   ```

   Opcionais: `WHATSAPP_TEMPLATE` (padrão `rpm_pedido_saiu`), `WHATSAPP_TEMPLATE_NEARBY` (padrão `rpm_pedido_chegando`), `WHATSAPP_TEMPLATE_NEXT` (padrão `rpm_voce_e_o_proximo`, só para mensagens antigas da fila), `WHATSAPP_TEMPLATE_LANGUAGE` (padrão `pt_BR`), `WHATSAPP_GRAPH_VERSION` (padrão `v23.0`; use a versão mostrada no painel da Meta).

6. Publicar a função (`npx supabase functions deploy dispatch-notifications --workdir .`) mexe no projeto hospedado e só acontece com autorização.

## Avisos no navegador (notificações) e o mapa antes da vez

Migrations `20261123120000` e `20261123120100`. Grátis: não passa pela Meta.

**Na página `/acompanhar/<token>`** o mascote (o motoboy da imagem em `public/courier/`) fala com o cliente e oferece **"Avisar sobre minha entrega"**. A permissão do navegador só é pedida depois desse toque, que é a regra dos navegadores. Ligado, o cliente recebe notificações **com a página fechada**:

| Quando | Aviso |
|---|---|
| A rota começa e há outras entregas antes | "Seu pedido saiu para entrega" |
| A parada dele vira a próxima (inclusive a primeira da rota) | "Você é o próximo!" |
| O motoboy chega a 500 m do endereço do pedido | "Seu pedido está chegando! Vá recebê-lo na porta." (também pelo WhatsApp) |
| O motoboy chega na porta (GPS a 100 m ou o deslizar "Deslize ao chegar no cliente" no app) | "O entregador chegou!" (só no navegador) |
| Entregue | "Pedido entregue" |

- **Android (Chrome, Samsung Internet):** funciona direto.
- **iPhone:** só funciona se o cliente adicionar a página à Tela de Início (iOS 16.4 ou mais novo). O mascote explica como fazer, e o ícone abre o mesmo pedido.
- **Um site não fica por cima de outros apps.** Isso exige um app instalado; a notificação é o jeito de um site avisar com a página fechada.

**Mapa antes da vez:** enquanto há entregas antes da dele, o cliente vê só a **região aproximada** do motoboy: um círculo de 800 m sobre a quadrícula de ~1 km onde ele está, e "a menos de 2 km de você", com a distância arredondada para cima de 500 em 500 m. O ponto exato apareceria parado na porta de outro cliente, por isso só aparece **quando é a vez dele**. Aí aparece o motoboy pequeno sobre um ponto azul, com "a 650 m de você", em passos de 50 m. Quando a loja já tem o caminho pelas ruas guardado, a página mostra a linha até o cliente, os minutos e os km que faltam (regras em [route-paths.md](route-paths.md)).

**Como funciona:**

```
página → subscribe_tracking_push(token, endpoint, chaves)   (anon; só serviços de push conhecidos; até 5 navegadores por pedido)
entrega muda de status ─trigger▶ delivery_notifications (canal PUSH, só se alguém ligou os avisos)
GPS do motoboy a ≤ 500 m do próximo ─trigger▶ COURIER_NEARBY (uma vez por pedido)
app do motoboy chama dispatch-notifications (como hoje; e a cada 30 s em rota)
  └─ claim_route_push (service_role) → Web Push cifrado (RFC 8291) e assinado (VAPID) → complete_notification
```

- Um aviso novo substitui um antigo que ainda não saiu ("chegando" torna "você é o próximo" inútil). Um aviso com mais de 15 minutos é descartado.
- O navegador que o serviço de push diz que não existe mais (404/410) é desligado.
- O endereço do navegador só pode ser de um serviço de push conhecido (Google, Apple, Mozilla, Microsoft): a função nunca posta em outro lugar. Ninguém lê `push_subscriptions` pela API.

**Configurar (feito por você):**

1. Gere e salve as chaves: `node scripts/generate-web-push-keys.mjs`, na pasta do projeto ligada ao Supabase. O script grava as duas chaves nos secrets de uma vez; a privada nunca aparece na tela. Rodar de novo troca o par.
2. Supabase: `PUBLIC_SITE_URL` com o endereço `https://` do site; opcional `WEB_PUSH_SUBJECT` (`mailto:` ou `https://`).
3. Vercel: `NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY` = a chave pública que o script mostra (a mesma do Supabase), depois um novo deploy. Sem ela, o mascote aparece mas não oferece os avisos.
4. Conferir: chamar a função sem usuário, só com a chave pública do site, responde 401 `RPM_AUTH_REQUIRED` quando está configurada e 503 `NOTIFICATIONS_NOT_CONFIGURED` quando falta ou está errada alguma chave.
4. Publicar a função de novo (`npx supabase functions deploy dispatch-notifications --workdir .`) mexe no projeto hospedado e só acontece com autorização. Sem as chaves do WhatsApp, a função agora envia só as notificações; sem nenhuma das duas, responde 503.

## O que ainda falta para a simulação

- **Quem chama a função:** o app do motoboy chama depois de iniciar a rota, de "Entregue" e de "Não consegui entregar" (é quando a próxima parada muda). A chamada nunca trava a rota: sem a função publicada, ela falha em silêncio.
- **A página `/acompanhar/<token>`** já existe: veja `docs/delivery-core-commands.md`, fatia 4. O link só abre em produção depois do deploy do site com `PUBLIC_SITE_URL` apontando para ele.
- **"Você é o próximo" pelo WhatsApp** (migration `20261115120000`) foi substituído pelo **"está chegando"** (migration `20261209120000`): mesmo gatilho do GPS que a notificação do navegador, a 500 m do cliente da vez, uma vez por pedido. Limite de 10 minutos e 3 tentativas.
- **Na página de acompanhamento,** com o motoboy a 500 m, o título vira "Seu pedido está chegando!" e o entregador diz "Estou chegando! Vá me receber na porta.".

## "O entregador chegou" (migration `20261222120100`)

A chegada na porta é registrada uma vez por tentativa, em `deliveries.arrived_at` / `arrival_source`:

- **GPS:** um ponto da rota a até 100 m do pino do cliente da vez, com precisão de 50 m ou melhor e de no máximo 2 minutos atrás (um ponto antigo enviado depois de uma queda de internet não conta).
- **Deslizar:** "Deslize ao chegar no cliente" no app (`mark_arrived_at_customer`), no mesmo lugar do "Deslize para confirmar a entrega", que aparece logo depois, para pino errado ou GPS fraco. Só o motoboy da rota, só para a parada da vez; repetir devolve o mesmo horário.

Na chegada: a página mostra "O entregador chegou!", o navegador recebe o aviso (se o cliente ligou os avisos) e, em pedido iFood, o passo `arrivedAtDestination` entra na fila na hora, em vez de esperar o "Entregue". **WhatsApp só se o "está chegando" não saiu** (migration `20270105120000`, pedido do Henrique em 28/12/2026): pedido sem ponto no mapa, ponto errado ou celular sem sinal nos 500 m. É a mesma linha da fila, e o texto é escolhido na hora do envio ("está chegando" no caminho, "chegou" na porta), então o cliente recebe um ou outro, nunca os dois. Se o "está chegando" foi tentado e recusado, ou está saindo naquele momento, a chegada não manda outro. Depois da chegada o "está chegando" não substitui mais o aviso "chegou". "Não consegui entregar" limpa a chegada: a nova tentativa chega de novo (a notificação e o passo do iFood continuam uma vez por pedido).
