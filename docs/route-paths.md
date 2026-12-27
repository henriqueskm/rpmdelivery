# Linha pelas ruas, km e minutos das rotas

Pedido do dono em 2026-12-22, depois da prévia do layout "Mapa inteiro". Vale nos dois layouts.

## O que a loja vê

- **Nos mapas** (Mapa inteiro, Montagem de rota e Acompanhar rotas): a rota é uma linha cheia pelas ruas. Uma linha **tracejada** é só a ordem das paradas. Ela aparece enquanto o caminho não chega, ou quando o Mapbox não responde.
- **Motoboy fora do caminho previsto** (a mais de 200 m dele) ou que entregou fora da ordem: o painel pede o resto da rota a partir de onde ele está, e a linha volta a seguir as ruas.
- **Na montagem:** "~23 min · 5,9 km, ida e volta". É a mesma conta de Sugerir rotas: ida, 3 min em cada porta e a volta para a loja. Um pedido sem endereço no mapa esconde o número, para não mostrar uma conta incompleta.
- **Na rota em preparação:** o mesmo número da montagem.
- **Na rota na rua:** "última entrega em ~8 min (1,9 km)", contado de onde o motoboy está. Sem GPS recente, com ocorrência aberta ou enquanto o caminho não chega, o número some.

Os minutos são de carro, sem trânsito ao vivo (perfil `mapbox/driving`).

- **Na fila de motoboys:** "volta em ~12 min" para quem está na rua: o que falta do caminho, 3 min em cada porta que falta e a volta para a loja. Quem volta antes aparece logo depois dos livres. Sem GPS, com ocorrência aberta ou sem o caminho das ruas aparece "sem previsão". Com ninguém livre, a Montagem mostra quem volta primeiro.

## Quando o Mapbox é consultado

A Directions API é cobrada por pedido, com até 25 pontos em cada um. As regras para gastar pouco:

1. **Uma viagem, um pedido.** O painel manda loja, paradas na ordem e loja de novo para `POST /api/routing/paths`.
2. **Só o que falta.** O servidor lê os trechos que a loja já tem (`read_route_paths`) e pede do primeiro ao último trecho que falta. Depois guarda (`save_route_paths`). Trocar a ordem só pede os pares novos.
3. **Só quando a loja para de clicar.** Na montagem o painel espera 1,2 s sem mudança. Em Sugestões de rota só a rota aberta é pedida, nunca as outras da lista.
4. **Nada enquanto o motoboy segue um caminho conhecido.** Motoboy andando, entrega feita e painel atualizando a cada 5 s não consultam nada. Atribuir a rota montada também não: é a mesma viagem.
5. **Uma vez por rota, com ou sem mapa na tela.** A coluna Motoboys também usa o caminho, para dizer quando cada um volta. Quase sempre a viagem já foi pedida na montagem e nada novo é cobrado.

6. **Um pedido quando ele sai do caminho.** O primeiro sai na hora, com o resto da rota inteiro. Se ele sair de novo, o painel espera 1 min desde o pedido anterior, depois 2, até 5 min entre um e outro. O ponto onde o motoboy estava não é guardado (`fromCourier`), só os trechos entre as paradas.

Se o Mapbox falhar, a linha fica reta e o painel tenta de novo a cada 5 min, até 3 vezes. O pedido de quem saiu do caminho segue a espera da regra 6.

## Onde fica guardado

`private.route_paths` (migration `20261230120000`), por loja e por trecho, com os pontos arredondados a 5 casas (cerca de 1 m). Vale 90 dias, como os tempos de Sugerir rotas (`private.route_legs`). Só as funções que conferem se a pessoa é da loja leem e gravam.

**Ordem de publicação:** o site pode ir ao ar antes da migration. Sem as funções no banco, a rota do servidor responde 503 e o painel continua com as linhas retas, como antes. O servidor usa o `MAPBOX_ACCESS_TOKEN` que já existe.

## No acompanhamento do cliente

Pedido do dono em 2026-12-23: aproveitar na página do cliente (`/acompanhar`) o caminho, os minutos e os km que o painel já guardou.

- **O que ele vê, na vez dele:** a linha azul do motoboy até o endereço dele, "Chega em cerca de 6 min" (a previsão da loja passa para baixo, menor) e "a 1,8 km pelas ruas".
- **Custo: nenhuma consulta nova de rota.** A página nunca pede rota ao Mapbox: `get_tracking` só lê `private.route_paths`. Sem caminho guardado, ou com o motoboy a mais de 200 m dele, a página fica como antes, sem linha.
- **O endereço dos outros clientes não sai do servidor.** O caminho guardado começa na loja ou na porta de outro cliente, então o banco corta e só manda o pedaço do motoboy até este cliente. Se o caminho começa na porta de outro cliente, só aparece depois que o motoboy andou 150 m dele. Antes da vez continua só a região aproximada, sem linha e sem minutos.
- **Chegou na porta** (GPS ou "Cheguei" no app): a linha, os minutos e a distância somem. **Cliente sem internet:** os minutos somem até a página voltar a atualizar.
- **Posição com mais de 2 min:** a linha fica e os minutos somem, porque a conta já não vale.

Migration `20270101120000_tracking_street_way.sql` (só funções). O site pode ir ao ar antes ou depois dela: sem o campo `courierWay` a página fica como antes.

## Código e testes

- `lib/routing/paths-handler.ts` e `services/routing/mapbox-directions.ts`: servidor.
- `features/operations/map/street-legs.ts`: regras puras (linha, corte no motoboy, contas). `use-street-legs.ts`: quando pedir.
- `private.street_way_ahead` e `private.tracking_street_way` (corte no servidor), `lib/tracking/view.ts` e `features/tracking/courier-way.ts`: página do cliente.
- `features/operations/courier-return.ts`: previsão de volta.
- `tests/unit/street-legs.test.ts`, `tests/unit/courier-return.test.ts`, `tests/unit/route-paths.test.ts`, `tests/sql/delivery-core/route-paths-contracts.sql` e `tests/e2e/map-layout.spec.ts`.
