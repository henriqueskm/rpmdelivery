# Concorrentes: o que funciona e do que reclamam

Pesquisa feita em 02/12/2026 nos sites, nas lojas de app e no Reclame Aqui. As avaliações são o feedback de quem já usa sistemas como o nosso: vale reler antes de cada recurso novo.

Fontes no fim. Os números (notas, preços, reclamações) são os de 02/12/2026.

## Quem são

| Sistema | O que é | Preço publicado | Nota do app do entregador |
|---|---|---|---|
| **Foody Delivery** | Logística para delivery com frota própria e empresas de motoboys. Desde 2015, diz fazer 4 milhões de entregas por mês. | A partir de R$ 152,30/mês (frota própria); R$ 319/mês para redes; R$ 0,35 por entrega + R$ 2.497 de implantação para empresas de motoboys | 4,1 (673 avaliações, Play Store) |
| **Saipos** | Sistema de gestão de restaurante (PDV, estoque, financeiro, delivery). Roteirização e app do entregador são um módulo pago. | Roteirização grátis até 100 pedidos/mês para quem já é cliente | 2,8 (194 avaliações, Play Store) |
| **Shipday** | Despacho para restaurantes e lojas, de fora do Brasil. | Grátis até 10 motoristas; planos pagos a partir de US$ 29 a 119/mês | 4,1 (1,2 mil avaliações, Play Store) |

## O que eles oferecem

**Foody:**
- **Despacho automático:** distribui os pedidos entre os motoboys.
- **Roteirizador:** várias entregas por viagem.
- **Escalas e diárias:** turnos com aceite e check-in.
- **Cronômetro de prazo** em cada pedido.
- **Taxa de entrega automática** por distância.
- **Acerto financeiro dos motoboys**, relatórios, dashboards e mapa de calor.
- **Hub logístico:** chama entregador sob demanda (frota do iFood) quando falta gente.
- **Chat** loja ↔ motoboy, link de rastreio para o cliente e mais de 150 integrações.

**Saipos:**
- Despacho automático para os entregadores disponíveis.
- Rota enviada direto ao app do motoboy.
- GPS no painel.

**Shipday:**
- Despacho por regras (próprios ou DoorDash/Uber).
- Rastreio por link e SMS.
- App com a marca da loja nos planos maiores.

## O que os usuários elogiam
- Mapa com os pontos das entregas no app (Foody).
- Abrir a rota inteira no Google Maps (Foody).
- Cálculo da rota (Foody).
- Ver os ganhos e o histórico. Um motoboy da Saipos reclamou que lá não tem e "a Foody tem".

## Do que reclamam

### Donos de restaurante (Reclame Aqui)

**Integração quebrando.** É a reclamação nº 1 na busca pela Foody: as 10 reclamações encontradas são sobre isso.
- **Pedido que não chega** no sistema de entregas.
- **Roteirização automática que para** depois de ligar o iFood.
- **Cliente do iFood sem aviso:** a loja despacha pela Foody e o cliente não recebe "saiu para entrega". Foram 2 meses de "o problema é do iFood" / "acione a Foody". O dono escreveu que gostava do sistema, mas ia trocar.
- **"Tem integração, mas não tem suporte":** com 3 sistemas ligados, cada um culpa o outro.

**Saipos:** reputação "Regular" (6,5/10).
- 302 reclamações em 6 meses, só 46% voltariam, e a resposta leva cerca de 13 dias.
- Temas:
  - não conseguir cancelar e continuar sendo cobrado;
  - implantação e integração com o iFood malfeitas;
  - sistema "engessado".

### Motoboys (Play Store)

**Avisos:**
- Som de pedido novo que não toca.
- Sem alerta por cima da tela.
- Pedido que demora a aparecer, e o motoboy perde entregas.

**Endereço:**
- **Endereço errado no Google Maps.** Aparece na Foody e na Shipday: com coordenadas, o Maps cai no número errado da casa (o mesmo aconteceu nos nossos testes).

**Ganhos e histórico:**
- **Não ver quanto ganhou**, quantas entregas fez nem o histórico (Saipos). O motoboy anota à mão.
- Histórico só do último dia (Shipday).

**Toques demais e telas difíceis:**
- Muitos toques para aceitar e dar saída em vários pedidos ("aceitar todos").
- Letra pequena.

**Atualizações e instabilidade:**
- Atualizações que tiram recursos que eles usavam, como o mapa e ligar para o cliente (Foody).
- App que trava em celular mais fraco (Galaxy A21s) e fecha sozinho.

**Login:**
- Código de login que expira e não chega.
- Sem botão de sair (Saipos).

**Localização:**
- **"Você está longe"** estando na porta do cliente (Saipos).
- Localização só com o app aberto (Foody).
- Desconfiança da localização "o tempo todo" (Shipday).

**Pedidos e contato:**
- Pedido alterado depois do despacho que não aparece para o motoboy (Shipday).
- Querem copiar o endereço e falar com o cliente.

## O que o RpmDelivery já cobre
- **No painel:**
  - cronômetro de prazo em cada pedido, na espera e na rota;
  - "Sugerir rotas", que agrupa e ordena pelo tempo nas ruas.
- **Para o motoboy:**
  - ganhos e histórico;
  - uma rota inteira iniciada com um deslize;
  - som próprio e aviso na hora;
  - GPS em segundo plano;
  - "Abrir navegação" pelo texto do endereço;
  - rota inteira no Google Maps (PR #99);
  - senha e "Esqueci a senha", com botão de sair.
- **Para a loja e o cliente:**
  - fechamento do dia;
  - link de rastreio e WhatsApp automático;
  - código do iFood, que confirma a entrega mesmo longe.

## O que vamos fazer (decidido em 02/12/2026)

**Copiar dos concorrentes:**
1. **Despacho automático:** o "Sugerir rotas" monta a rota sozinho quando um motoboy fica 1º da fila, opcional por loja.
2. **Cronômetro no app do motoboy:** contagem regressiva com cores, em vez de só "Prazo 19:40".
3. **Relatórios:**
   - tempo médio de entrega e atrasos;
   - entregas por motoboy e por bairro;
   - mapa de calor.
4. **Chat** entre a loja e o motoboy.

**Para não repetir as reclamações:**
1. **Situação do iFood em cada pedido no painel:** se o iFood aceitou "saiu", "chegou" e "entregue", com aviso quando recusar. O problema aparece antes de virar reclamação, e não fica "a culpa é do outro".
2. **Explicar no app por que pedimos a localização "o tempo todo"**, antes de o Android perguntar.
3. **Notas de cada versão** dizendo o que mudou, e nunca tirar um recurso sem avisar.
4. **Cancelamento fácil, sem fidelidade, e suporte rápido**, com canal direto e resposta no mesmo dia.
5. **App leve**, testado em celular mais fraco.

**Ficou para depois:**
- Taxa de entrega cobrada do cliente por distância.
- Escalas com check-in.
- Mapa com os pontos dentro do app.
- Chamar entregador avulso.

## Fontes
- Foody Delivery: [frota própria](https://foodydelivery.com/delivery/), [planos](https://foodydelivery.com/plans/), [app na Play Store](https://play.google.com/store/apps/details?id=com.foody.delivery&hl=pt_BR)
- Saipos: [roteirização](https://saipos.com/sistema/roteirizacao-de-entregas), [Reclame Aqui](https://www.reclameaqui.com.br/empresa/saipos/), [Saipos Entregador na Play Store](https://play.google.com/store/apps/details?id=com.saipos.mobiledeliveryrouting&hl=pt_BR)
- Shipday: [planos](https://shipday.com/pricing), [Shipday Drive na Play Store](https://play.google.com/store/apps/details?id=com.shipday.driver&hl=en_US&gl=US)
- Reclame Aqui: [busca "foody delivery"](https://www.reclameaqui.com.br/busca/?q=foody%20delivery), [reclamação do despacho sem aviso ao cliente](https://www.reclameaqui.com.br/ifood/problema-no-despacho-dos-pedidos_kThWHl21cG6rD5fd/)
- O Capterra (avaliações de donos da Shipday) pediu verificação de robô e ficou de fora.
