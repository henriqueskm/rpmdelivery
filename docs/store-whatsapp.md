# WhatsApp da loja (Orkesio)

Os avisos automáticos ("saiu para entrega" e "está chegando" ou "chegou", regras em [customer-notifications.md](customer-notifications.md)) saem do **número da própria loja**. O dono lê um QR Code em Integrações, como no WhatsApp Web. Decisão do Henrique em 26/12/2026: Orkesio, número de cada loja, em vez da API oficial da Meta.

A Orkesio (antiga uazapi, [docs.orkesio.com](https://docs.orkesio.com/)) **não é ligada à Meta**: o WhatsApp pode bloquear um número por usar uma conexão não oficial. O que reduz o risco aqui: no máximo dois avisos por pedido, só para quem acabou de pedir, um de cada vez com pausa entre eles, e sem insistir quando o WhatsApp limita conversas novas.

## Peças

| Peça | O que faz |
| --- | --- |
| Migration `20270102120000_store_whatsapp.sql` | `private.store_whatsapp`: uma linha por loja (id e token na Orkesio, estado, número, pausa). A fila continua sendo `delivery_notifications`, igual. Testes: `tests/sql/delivery-core/store-whatsapp-contracts.sql`. |
| `supabase/functions/_shared/store-whatsapp/` | Pedidos e respostas da Orkesio (`orkesio.ts`), estado e envio da rota (`inbox.ts`), o que a função aceita (`request.ts`). Testes: `tests/unit/store-whatsapp.test.ts`. |
| `whatsapp-connect` | Chamada pelo cartão e pelo painel (com o JWT do usuário): `connect` (QR Code ou código), `status`, `disconnect`. Só dono ou gerente liga, desliga e recebe o código. |
| `dispatch-notifications` | Se a loja da rota ligou o número, envia por ele. O número da plataforma (Meta) nunca escreve para os clientes dessa loja, nem com os avisos pausados. |
| Cartão `features/integrations/whatsapp/` | Ligar, pausar, desligar, último aviso e quantos não saíram. Testes: `tests/e2e/store-whatsapp.spec.ts`. |
| `features/operations/live/use-whatsapp-alert.ts` | O painel confere o número ao abrir e a cada 5 minutos, e avisa quando desconectou. |

## Regras

- **O token da loja nunca sai das funções.** O painel só vê estado, número e contagens. Os registros guardam só o código do erro, nunca telefone ou texto.
- **Número fora:** antes de enviar, a função confere o estado. Fora, nada é reservado nem enviado à Orkesio, que seguraria o aviso por até 1 hora. O aviso espera na nossa fila e vence nos limites de sempre (30 minutos o "saiu", 10 o "está chegando").
- **Caiu, mas continua pareado:** a função pede para a ligação voltar sozinha. Se na conferência seguinte continuar fora, a loja é avisada.
- **Sem resposta no envio:** a função procura a mensagem pelo nosso id (`track_id`) antes de tentar de novo, para o cliente não receber duas vezes.
- **Telefone sem WhatsApp** ou limite de conversas novas: falha definitiva, sem nova tentativa.
- **Loja avisada:** o risco de bloqueio e o papel da Orkesio são conversados com a loja na contratação (decisão do Henrique em 27/12/2026). O cartão não repete o aviso; a página de privacidade continua citando a Orkesio.
- **Histórico:** ao ligar, pedimos à Orkesio só 1 dia de conversas (o mínimo). O RpmDelivery não lê conversas.
- **Desligar** remove o RpmDelivery dos aparelhos conectados e apaga o número na Orkesio e aqui.

## Textos

Aprovados pelo Henrique em 27/12/2026 (`messageText`, em `orkesio.ts`):

- **Saiu para entrega:** "🛵 Seu pedido de *Loja* saiu para entrega! / No link você acompanha a entrega pelo mapa, vê a previsão e pode falar com o motoboy pelo chat: *link*"
- **Com código na entrega** (opção da loja ligada, pedido com celular e fora do iFood), a mesma mensagem termina com: "🔑 O *código de entrega* também está no link. Informe ao motoboy quando ele chegar." Os números ficam só na página.
- **Está chegando:** "📍 Seu pedido de *Loja* está chegando! O motoboy já está perto do seu endereço. / Acompanhe por aqui: *link*"

- **Chegou** (só quando o "está chegando" não saiu; proposto em 28/12/2026): "🏠 O motoboy chegou com o seu pedido de *Loja*! Ele está te esperando na porta. / Se precisar, fale com ele pelo chat: *link*", com "🔑 Informe o *código de entrega* que está no link." na mesma regra do código. Pela Meta, sai o modelo do "está chegando".

O texto diz "acompanha a entrega pelo mapa", e não "vê o motoboy": antes da vez do cliente, a página mostra só a região aproximada.

O começo do link é o segredo `PUBLIC_SITE_URL`: `https://www.rpmdelivery.com.br` (sem www redireciona).

## Publicar

1. Na Orkesio (app.orkesio.com), assinar o plano e abrir os detalhes do servidor: **Server URL** e **Admin Token**.
2. Aplicar a migration `20270102120000_store_whatsapp.sql` (antes das funções).
3. Guardar os segredos no Supabase. Eles não vão para o chat nem para arquivos. `PUBLIC_SITE_URL` já existe e precisa apontar para o site:
   ```
   npx supabase secrets set ORKESIO_SERVER_URL=<server_url> ORKESIO_ADMIN_TOKEN=<admin_token> --workdir .
   ```
4. Publicar as funções:
   ```
   npx supabase functions deploy whatsapp-connect --workdir .
   npx supabase functions deploy dispatch-notifications --workdir .
   ```
5. Site: sem a migration, o cartão não aparece; sem os segredos, ele explica que ainda não foi publicado.
6. Testar na Family test com um número que não seja o principal de uma loja: ligar, criar um pedido para um celular de teste, iniciar a rota pelo app e conferir os dois avisos. Depois, remover o aparelho no celular e conferir o aviso no painel.

## Ainda não verificado

Escrito pela documentação da Orkesio; falta o primeiro uso real:

- o endereço do servidor: o da API nova (a página de migração fala em `<assinatura>.orkesio.dev`), não o antigo `uazapi.com`;
- o código de erro de um telefone sem WhatsApp;
- se um envio com `async: false` responde em menos de 20 segundos;
- quanto tempo a ligação leva para voltar sozinha depois de cair.
