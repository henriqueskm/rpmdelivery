# Integração direta com o Anota AI

Para lojas que usam o cardápio do Anota AI **sem** um PDV no meio (as lojas com a Saipos ligada ao Anota AI vão pela Saipos, [Open Delivery](integrations.md)). Segue a base comum de [integrations.md](integrations.md).

Documentação oficial: Portal de Integração do Anota AI (`integracao.anota.ai`, precisa de login da conta de parceiro RPMDELIVERY) → Documentação: API de autenticação OAuth, API Integration Partner, Webhooks de pedidos, API de Pedidos v2 e Headers HTTP.

O Anota AI **não tem API de logística**: não há como mandar motoboy, saída ou chegada. O que volta é só o pedido **finalizado** quando o motoboy entrega.

## Peças

| Peça | O que faz |
| --- | --- |
| `supabase/functions/_shared/anota-ai/` | Endereços e token do parceiro (`api.ts`, `client.ts`), leitura do pedido (`order.ts`), webhook (`webhook.ts`), finalizar (`send.ts`) e leitura de reserva (`poll.ts`). Testes em `tests/unit/anota-ai.test.ts`. |
| `anota-ai-connect` | Chamada pelo cartão (com o JWT do usuário). Salva o vínculo como `PENDING` com um token novo de webhook, chama `linkpage-by-token` com a Chave de integração da loja e, aceito, liga (`ACTIVE`). A chave não fica guardada. |
| `anota-ai-webhook` | Chamada pelo Anota AI (sem JWT do Supabase). Os três webhooks da loja (`?event=accept|update|cancel`) com o nosso token em `Authorization`. Traz o pedido de entrega quando a loja aceita (check 1 ou 2) e cancela o que ainda espera quando o Anota AI cancela. |
| `anota-ai-outbox` | Chamada pelo app do motoboy (rota) e pelo painel a cada minuto (loja). Entregue → `POST /order/finalize/{id}`. Com a loja, também lê os pedidos abertos no Anota AI (no máximo a cada 45 s) e traz os que o webhook perdeu (o Anota AI desiste do webhook depois de 5 tentativas). |
| Migration `20261229120000_anota_ai.sql` | Token OAuth do parceiro compartilhado (1 h; a rota de token aceita só 15 chamadas por minuto), a vez da leitura de reserva por loja e "quais destes pedidos já entraram". Só `service_role`. Testes em `tests/sql/delivery-core/anota-ai-contracts.sql`. |
| Cartão `features/integrations/anota-ai/connect.tsx` | ID da loja, Chave de integração (escondida) e "Marcar como finalizado no Anota AI quando o motoboy entregar" (desmarcado = `settings.statusSync=false`: nada volta e o painel não chama o outbox nem a leitura de reserva). |

## Regras

- Entra só pedido `DELIVERY` aceito pela loja (check 1 em produção ou 2 pronto). Em análise (0), agendado (-2) ou finalizado lá (3) não entra. Retirada e consumo no local nunca entram.
- Pedido do iFood que passa pelo Anota AI (`salesChannel: ifood`) entra como "iFood", sem telefone (contato "Pelo app do iFood"), e é deixado de fora quando a loja já recebe o iFood direto (`IFOOD_MERCHANTS`).
- Nº do pedido no painel = `shortReference` do Anota AI.
- O RpmDelivery nunca aceita, recusa ou cancela pedido no Anota AI. Só finaliza o entregue (se a loja deixou marcado).
- Webhook: 401 para token errado; 200 sempre que tentar de novo não adianta (loja desconhecida, pedido que não levamos, pedido recusado pelo banco, que vira aviso na tela Integrações); 500 só quando o nosso banco falhou (o Anota AI tenta de novo).
- **Impressora:** o cupom do Anota AI que a impressora capturar ainda aparece na caixa da impressora. Não lance à mão (o cartão avisa).
- **Desligar** no RpmDelivery não avisa o Anota AI: os webhooks continuam chegando e são respondidos 200 sem fazer nada. Para parar de vez, desligar a integração também no admin do Anota AI.

## Ligar (feito pelo Henrique)

O Client ID e o Client Secret ficam no perfil da conta de parceiro no Portal de Integração. Eles **não** vão para o chat nem para arquivos.

1. Aplicar a migration `20261229120000_anota_ai.sql` (depois da `20261225120000` da base).
2. Guardar os segredos, digitando no terminal do PC:
   ```
   npx supabase secrets set ANOTA_AI_CLIENT_ID=<client_id> ANOTA_AI_CLIENT_SECRET=<client_secret> --workdir .
   ```
3. Publicar as funções:
   ```
   npx supabase functions deploy anota-ai-connect --workdir .
   npx supabase functions deploy anota-ai-webhook --no-verify-jwt --workdir .
   npx supabase functions deploy anota-ai-outbox --workdir .
   ```
4. Publicar o site (o cartão passa a mostrar "Ligar o Anota AI").
5. Teste com a conta grátis de 7 dias (anota.ai): no admin, Configuração Geral → Integrações, copiar o ID da loja e a Chave de integração; no RpmDelivery, Integrações → Anota AI → colar e "Ligar o Anota AI". Fazer um pedido de entrega no cardápio e aceitar no Anota AI: ele aparece em Aguardando despacho. Nos logs, `anota-ai-webhook accept IMPORTED` ou `update IMPORTED`. Entregar pelo app do motoboy e conferir no Anota AI o pedido como finalizado.
6. Homologação: pelo e-mail que o portal indica (`integracao-anota-ai@ifood.com.br`), depois do teste acima.

## Ainda não verificado

Tudo foi escrito pela documentação. Falta o primeiro uso real:
- onde o admin mostra o ID da loja (o cartão pede os dois; se a chave for um JWT com `idpage`, a função confere que é a mesma loja);
- se uma loja pode ter dois parceiros ao mesmo tempo (um PDV e o RpmDelivery);
- se o webhook de aceite chega com check 1 quando a loja aceita, ou se só o `orderUpdated` traz o aceite (o código trata os dois);
- se `finalize` é aceito direto de "em produção" (1) sem passar por "pronto" (2); a doc diz que sim.
