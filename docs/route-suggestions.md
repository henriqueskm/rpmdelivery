# Sugestão de rotas (montagem automática)

Estudo e decisão de 2026-11-22. Opção escolhida: **desvio pelo tempo nas ruas, com as regras da loja como explicação** (opção C do estudo). As alternativas descartadas:
- só texto de rua e bairro;
- só linha reta;
- resolvedor completo (OR-Tools/VROOM, que exige servidor próprio);
- API de otimização do Mapbox (até 12 pontos, sem explicação).

## O que a loja vê

No painel real, **Sugerir rotas** fica na Montagem, no aviso de motoboy livre e, no celular, na barra do topo. Ele abre o mapa com a lista **Sugestões de rota** ao lado (embaixo, no celular). É a mesma tela nos dois layouts:
- no **Mapa inteiro**, a lista ocupa o lugar da aba Montagem, no mesmo mapa. Clicar na aba Montagem volta para a montagem manual;
- nas **Colunas**, o mapa cobre as colunas, que continuam montadas por baixo e voltam quando a tela fecha (×, Esc ou "Ajustar na montagem").

**No mapa:**
- a rota aberta fica em laranja, com as paradas numeradas e a linha pelas ruas. Os outros pedidos ficam transparentes;
- clicar num pedido transparente abre a rota dele. Se ele estiver fora das rotas, entra na rota aberta;
- clicar num pedido da rota aberta tira ele dali. No toque, o pedido abre primeiro e o botão diz o que vai acontecer;
- o "!" vermelho no pino mostra quem pode atrasar pelos tempos da rota.

**Na lista**, cada rota mostra o motoboy, os minutos, os km, as entregas e quantas podem atrasar. A rota aberta mostra o motivo de cada pedido estar ali. As regras ficam no "?".

**O que a loja pode fazer:**
- tirar um pedido (×). A ordem, os tempos e os motivos são refeitos na hora (`rebuildRoute`), e o pedido vai para "Tirados das rotas", de onde pode voltar;
- escolher o motoboy da rota. As outras rotas seguem a ordem da fila;
- **Atribuir rota**: cria a rota e passa para a próxima sugestão. Nada é salvo antes disso;
- **Ajustar na montagem**: leva os pedidos e o motoboy para a montagem manual.

**Enquanto a tela está aberta:**
- a lista não muda de lugar sozinha. Um pedido novo aparece como "1 pedido novo chegou", com **Atualizar**;
- um pedido despachado ou cancelado sai da rota dele;
- o despacho automático espera.

Pedidos sem pino confirmado no mapa ficam de fora, com o número de cada um.

**Custo do Mapbox:** o caminho pelas ruas só é pedido para a rota aberta (`docs/route-paths.md`). Nas Colunas, a primeira abertura cria um mapa a mais, e as seguintes usam o mesmo.

**Código** (`features/operations/suggestions/`): `suggested-routes.ts` tem as regras da tela (puras), `suggestions-data.ts` os dados, `use-suggestions.ts` o estado e `suggestions-panel.tsx` a lista.

## Regras (`features/route-planning/grouping.ts`)

Valores padrão, decididos pelo dono em 2026-11-22 e apertados em 2026-11-23 (migration `20261202120000`):

| Regra | Valor |
|---|---|
| Entregas por rota | até **8** (pensando em restaurantes com alto volume) |
| Desvio para entrar "no caminho" | até **7 min** (era 10) |
| Bairros vizinhos | até **1,5 km** entre os centros dos bairros (era 2 km) |
| Espera para agrupar | **nenhuma**: sugere com o que existe agora |
| Tempo em cada porta | 3 min |

**Como uma rota é montada:**
1. Ela começa pelo pedido mais urgente que sobrou, que é o pedido base.
2. Depois, um candidato por vez, entra o que tiver o motivo mais forte. A força vai de mesmo endereço (pino a até 40 m, ou mesma rua e número) a mesma rua, mesmo bairro, bairro vizinho e, por último, no caminho.
3. Entre candidatos com o mesmo motivo, ganha o de menor desvio.

**Desvio** é quanto o motoboy roda a mais do que a maior das duas viagens: a rota como está, ou o pedido sozinho. A medida é simétrica de propósito:
- 3 km numa estrada fica no caminho de 7 km na mesma estrada, não importa qual pedido chegou primeiro;
- um pedido na direção oposta custa quase a viagem inteira.

**Motoboy livre sobrando** (decisão do dono em 2026-11-23: um motoboy sair com várias entregas enquanto outro fica parado é injusto):
- Depois de montar as rotas, enquanto houver **mais motoboys livres na fila do que rotas**, a rota mais longa é dividida em duas. Isso se repete até ter uma rota por motoboy livre, ou até não haver mais o que dividir.
- A divisão testa todas as formas de partir a rota (até 2⁷ = 128) e escolhe, pela ordem:
  1. menos atrasos;
  2. menos minutos de atraso;
  3. a mais longa das duas rotas, em minutos inteiros, o mais curta possível (o trabalho dividido de forma justa);
  4. menos tempo rodando no total.
- O mesmo endereço nunca é separado.
- Cada parte ganha o seu pedido base, o mais urgente dela, e os motivos são refeitos dentro dela.
- A rota aberta mostra "Dividida da rota de #23 para nenhum motoboy ficar parado", e quanto o pedido mais ajudado chega antes do que chegaria na rota inteira.
- Com um motoboy livre, ou nenhum, nada muda: as rotas ficam como foram montadas.

**Quando um pedido não entra:**
- quando o desvio passa do limite. O mesmo endereço sempre entra;
- quando faz outro pedido atrasar em relação ao horário prometido;
- quando entraria só "no caminho" (sem mesma rua, bairro ou bairro vizinho) e chegaria mais de **15 min** depois do que chegaria sozinho. Decisão do dono em 2026-12-08, depois do teste de pico: um pedido a 300 m da loja ia no fim de uma rota de 5 km, quase 50 min depois, porque entregá-lo primeiro atrasaria um pedido longe. Agora ele vira uma rota curta própria. O limite fica em `onTheWayWaitSeconds` (padrão 900) e vale também para o despacho automático que completa uma rota já montada.

**A ordem final** testa todas as sequências possíveis (até 8! = 40.320) e escolhe pela ordem:
1. menos atrasos;
2. menos minutos de atraso;
3. menos minutos rodando;
4. clientes atendidos mais cedo.

**Normalização do texto:** acentos, maiúsculas e abreviações (R., Av., Jd., Vl., Pq.) não separam o mesmo lugar.

## Tempos pelas ruas (F2)

**De onde vêm os tempos:**
- Ao abrir **Sugerir rotas**, o painel manda para `POST /api/routing/legs` (`lib/routing/legs-handler.ts`) a loja e os pedidos com pino, em até 60 pontos, primeiro os mais urgentes.
- O servidor confere o login com o token do usuário.
- Ele lê os trechos que a loja já tem (`read_route_legs`) e pede ao Mapbox Matrix só os que faltam (`lib/routing/leg-blocks.ts`).
  - O Mapbox cobra por elemento (origens × destinos), não por pedido. Por isso o servidor pede os trechos que faltam, e não um bloco inteiro em volta deles: um pedido novo entre 40 conhecidos custa a linha e a coluna dele (80 elementos), e não os blocos de 12 × 12 que ele toca (816).
  - Pontos que precisam dos mesmos destinos vão no mesmo pedido: os pedidos antigos pedem só os novos, e os novos pedem todos. Dois grupos se juntam quando isso desperdiça até 24 elementos, para não multiplicar pedidos.
  - Cada pedido leva até 25 pontos, no máximo 25 pedidos por vez, 3 ao mesmo tempo (o token aceita 60 por minuto).
- Depois guarda os trechos novos (`save_route_legs`).

**O cache:**
- Fica em `private.route_legs`, separado por loja.
- Os pontos são arredondados a 5 casas, cerca de 1 m.
- Um trecho vale por 90 dias, e depois é pedido de novo.
- Como cada trecho só é pago uma vez, os 100 mil elementos grátis por mês do Mapbox cobrem milhares de pedidos.

**Quando falta algum tempo:** se o Mapbox falhar (limite, fora do ar, tempo esgotado), a resposta traz o que se sabe com `partial: true`. Os trechos sem tempo usam a estimativa, e a tela diz se os tempos são das ruas, parciais ou estimados.

**Os limites da loja:**
- Ficam em `restaurants.route_max_stops`, `route_max_detour_minutes` e `route_neighbor_meters`.
- Os padrões são 8 entregas, 7 min e 1,5 km. A migration `20261202120000` passou para os novos padrões as lojas que ainda estavam em 10 min e 2 km; quem tinha mudado em Dados da loja manteve o seu valor. Antes disso, ela põe o +55 no celular das lojas gravadas antes da regra de celular (só os 11 dígitos): sem isso, qualquer mudança na linha da loja era recusada, inclusive salvar os limites e o prazo padrão.
- O dono ou o gerente muda em **Dados da loja → Montagem automática** (`set_route_settings`). Os outros membros só leem.

**O token:** o servidor usa o `MAPBOX_ACCESS_TOKEN`, o token sem restrição de URL. O token do mapa, restrito ao site, não serve aqui.

## Bairros vizinhos e motoboy livre (F3)

**Bairros vizinhos pelo histórico:**
- `get_neighborhood_centers(restaurant)`, da migration `20261129120000`, só para membros da loja, calcula o **centro de cada bairro**. É a média dos pinos dos pedidos da loja nos últimos 180 dias, só os confirmados no mapa.
- O bairro é agrupado sem diferenciar maiúsculas. No painel, as grafias que se normalizam igual, como "Jd." e "Jardim", são somadas pelo número de pedidos.
- Dois bairros são vizinhos quando os **centros** estão a até a distância da loja (1,5 km por padrão). O motivo aparece como "Bairro vizinho de #X".
- Um bairro sem histórico volta a usar a distância entre os dois pedidos.
- Com os centros, dois bairros cujos centros estão longe não são vizinhos, mesmo que estes dois pedidos estejam perto.

**Motoboy livre:**
- Quando o primeiro motoboy da fila está livre e há pedidos esperando com pino, o painel mostra **"Bruno Alves está livre · 4 pedidos esperando com endereço no mapa"**, com **Sugerir rotas** e **Agora não**.
- "Agora não" esconde o aviso para aquele motoboy até chegar mais pedido.
- O aviso não aparece enquanto uma rota está sendo editada. Nunca cria rota sozinho.

## Fases

- **F1:** regras e desvio estimado em linha reta × 1,35, a 25 km/h.
- **F2:** tempos reais pelas ruas, com cache por loja e limites ajustáveis pela loja. A estimativa continua como reserva.
- **F3 (esta):** centros dos bairros aprendidos com o histórico da loja, e o aviso de motoboy livre com pedidos esperando.

## Testes

- `tests/unit/route-suggestions.test.ts` cobre:
  - normalização;
  - cada motivo;
  - limite de 8;
  - atraso;
  - desvio (incluindo o mesmo endereço sem limite);
  - resultado sempre igual.
- `tests/unit/route-legs.test.ts` cobre:
  - os pedidos ao Mapbox: cada trecho que falta é pedido, até 25 pontos, e um pico de 40 pedidos chegando um a um paga cada trecho uma vez só;
  - a rota do servidor: cache, pedir só o que falta, salvar, falha do Mapbox, login inválido e outra loja.
- `tests/sql/delivery-core/route-legs-contracts.sql` cobre:
  - cache por loja, arredondamento, 90 dias e valores inválidos;
  - tabela inacessível diretamente;
  - limites (padrões, dono, operador, faixas).
- `tests/e2e/operations-live.spec.ts` ("sugerir rotas") cobre:
  - a tela, os motivos e os pedidos sem pino;
  - o preenchimento da Montagem e o `create_route` com a sequência e o motoboy;
  - os tempos das ruas separando bairros vizinhos;
  - os limites da loja;
  - a queda para a estimativa.
- `tests/unit/suggested-routes.test.ts` cobre tirar, pôr de volta, motoboy de cada rota, rota atribuída e pedido que saiu da fila.
- `tests/e2e/suggested-routes.spec.ts` cobre a tela no mapa, nas colunas e no celular, e quantos mapas e caminhos são pedidos ao Mapbox.
- `tests/e2e/store-profile.spec.ts` cobre os limites em Dados da loja.
