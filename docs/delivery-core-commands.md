# Núcleo operacional — comandos (RPCs)

Objetivo: permitir a **simulação familiar** de ponta a ponta — loja cria pedido, monta rota, motoboy sai, entrega (ou falha), retorna e volta à fila; cliente acompanha pelo link.

O painel da loja (`/dashboard`) usa dados reais desde a fatia 5; o `/preview/operacao` e o app Android ainda usam dados fictícios. Este documento define os comandos reais do banco que vão substituí-los. Toda escrita continua passando somente por RPCs `SECURITY DEFINER`; nenhuma tabela operacional recebe `INSERT/UPDATE/DELETE` direto.

## Princípios

- **Identidade vem do servidor.** O ator é sempre `auth.uid()`. Nenhum `user_id`, `actorId` ou papel é aceito do cliente.
- **Locks na ordem fixa** para evitar deadlock: `courier_shifts` → `routes` → `deliveries`. Toda RPC que muda uma entrega trava a linha da entrega (`FOR UPDATE`).
- **Travar e conferir são comandos separados.** Em READ COMMITTED, uma única expressão (`if trava(...) and exists(...)`) usa o snapshot tirado *antes* de esperar o lock e enxerga o estado antigo. Isso deixou o mesmo pedido entrar em duas rotas no teste de corrida do PostgreSQL 17 (o PGlite, com conexão única, não reproduz). Primeiro trava, depois confere num statement novo, ou lê a linha no próprio `SELECT ... FOR UPDATE`.
- **Idempotência.** Comandos que criam algo recebem `p_request_id uuid` gerado pelo app. Repetir o mesmo comando (rede ruim, retry do Android) devolve o mesmo resultado sem duplicar. Isso prepara o modo offline do app do motoboy.
- **Repetir uma transição já aplicada é sucesso** (ex.: aprovar turno já aprovado). Transição conflitante é erro.
- **Erros com código estável** `RPM_*` para o front traduzir em mensagens.
- Prazos usam `timestamptz` e relógio do servidor (`clock_timestamp()`), nunca o relógio do aparelho.

## Fatias

| Fatia | Comandos | Estado |
| --- | --- | --- |
| 1. Pedidos e turnos | `create_order`, `cancel_order`, `request_shift`, `review_shift`, `end_shift` | no `main` (PR #24) |
| 2. Montagem de rota | `create_route`, `update_route_composition`, `release_route_pickup`, `revoke_route_pickup`, `cancel_route` | no `main` (PR #25) |
| 3. Execução da rota | `start_route`, `complete_delivery`, `report_delivery_failure`, `decide_delivery_failure`, `cancel_delivery_on_route`, `requeue_delivery`, `arrive_at_store`, `record_courier_locations` | no `main` (PR #26) |
| 4. Rastreamento público | `get_tracking(token)` (anon, dados mínimos) + link WhatsApp `wa.me` (`lib/tracking/links.ts`) | no `main` (PR #27) |
| 5. Painel da loja | `get_operations_board(restaurant)` (leitura agregada) e o `/dashboard` ligado aos comandos das fatias 1–3 | no `main` (PR #32) |
| 6. App do motoboy | `get_courier_home()` (leitura da tela inicial) e o app Android ligado aos comandos do motoboy | no `main` (PR #33) |
| 7. Turno no bolso | Serviço do turno no Android: avisos da fila e GPS da rota (`record_courier_locations`) | no `main` (PR #34) |
| 8. Ganhos do motoboy | `set_courier_pay`, `get_courier_pay`, `get_courier_history` e `today` em `get_courier_home` | **em revisão** |

Fora do caminho até a simulação: otimização/planejamento automático, push, WhatsApp/SMS por API, taxa por km, ofertas externas.

## Fatia 1 — Pedidos e turnos

### Mudanças de schema

`restaurants.default_delivery_promise_minutes` (1–240, padrão 60).

`orders` ganha: `complement`, `latitude`/`longitude` (opcionais, em par), `address_provider`/`address_provider_id` (mesma regra de `restaurants`), `ordered_at`, `promised_minutes` (1–240), `created_by`, `client_request_id` (único por restaurante).

Coordenadas são **opcionais**: em cidade pequena a geocodificação pode falhar e a loja não pode ficar travada. Sem coordenada, a entrega funciona, mas sem mapa/ETA para aquele cliente.

### Comandos

| RPC | Quem | Regra |
| --- | --- | --- |
| `create_order(...)` | membro ativo (inclui OPERATOR) | Cria `orders` (OPEN) + `deliveries` (WAITING) na mesma transação. Idempotente por `p_request_id`. Telefone `+55` + DDD + 8/9 dígitos. `ordered_at` entre 24 h atrás e agora; padrão = agora. Promessa padrão = do restaurante. |
| `cancel_order(restaurant, order)` | membro ativo | Com a entrega WAITING (fora de rota) ou RETURN_TO_STORE depois que o motoboy chegou. Cancelamento em rota é da fatia 3. Repetir é sucesso. |
| `request_shift(restaurant)` | motoboy | Exige cadastro completo e vínculo ACTIVE. Cria turno PENDING. Já existe turno aberto na mesma loja → devolve o existente; em outra loja → `RPM_SHIFT_OPEN_ELSEWHERE`. |
| `review_shift(restaurant, shift, approve)` | membro ativo (inclui OPERATOR) | PENDING → AVAILABLE (`started_at = available_since = agora`) ou REJECTED. Revalida vínculo ACTIVE na aprovação. |
| `end_shift(shift)` | o próprio motoboy ou membro ativo da loja | PENDING ou AVAILABLE → ENDED, sem rota ativa no turno. ON_ROUTE/RETURNING → `RPM_SHIFT_BUSY`. |

**Decisão:** OPERATOR pode aprovar turno. Quem está no balcão é quem vê o motoboy chegar; exigir gerente travaria a operação. Convites e vínculo continuam restritos a OWNER/MANAGER.

### Leituras

Continuam pelas tabelas com RLS existente (pedidos, entregas, turnos e rotas do próprio restaurante; motoboy vê só os próprios turnos). Uma RPC agregada de leitura para o painel fica para quando o painel for ligado aos dados reais.

## Fatia 2 — Montagem de rota

Segue o contrato já registrado em `docs/delivery-deadlines-pickup.md`: a rota nasce PREPARING com um motoboy reservado; a loja ajusta a composição, libera a retirada, e só então (fatia 3) o motoboy pode iniciar.

### Mudanças de schema

`routes` ganha: `composition_version` (começa em 1), `pickup_released_at`/`pickup_released_by`, `cancelled_at`/`cancelled_by`, `created_by` e `client_request_id` (único por restaurante).

### Exclusividade da entrega

Uma entrega só entra numa rota se estiver **WAITING**, verificado com a linha travada (`FOR UPDATE`). Ao entrar vira ASSIGNED; ao sair (remoção ou cancelamento da rota) volta para WAITING. Assim a mesma entrega nunca fica em duas rotas ativas, mesmo com dois operadores clicando ao mesmo tempo. As entregas são travadas em ordem de `id` para evitar deadlock entre comandos concorrentes.

### Comandos (todos: membro ativo da loja, inclusive OPERATOR)

| RPC | Regra |
| --- | --- |
| `create_route(restaurant, request_id, shift, delivery_ids[])` | Turno da loja em AVAILABLE, vínculo ACTIVE, sem outra rota ativa do motoboy. 1–30 entregas, sem repetição, todas WAITING. A ordem do array é a sequência. Idempotente por `request_id`. |
| `update_route_composition(restaurant, route, expected_version, delivery_ids[])` | Só PREPARING. `expected_version` diferente da atual → `RPM_ROUTE_STALE` (a tela recarrega). Mudar o **conjunto** limpa a liberação; só reordenar mantém. Toda mudança incrementa a versão. Lista idêntica é no-op. Com o despacho automático ligado, a entrega que saiu fica fora dele, como em `cancel_route`. |
| `release_route_pickup(restaurant, route, expected_version)` | Só PREPARING e na versão atual. Repetir mantém o horário original. |
| `revoke_route_pickup(restaurant, route)` | Só PREPARING. Repetir é sucesso. Depois de ON_ROUTE é recusado. |
| `cancel_route(restaurant, route)` | Só PREPARING. Entregas voltam para WAITING; o motoboy volta a ficar livre. Repetir é sucesso. Com o despacho automático ligado, as entregas ficam fora dele (`auto_dispatch_held_at`, migration `20270110120000`) até entrarem numa rota ou até `return_to_auto_dispatch`. |
| `return_to_auto_dispatch(restaurant, deliveries[])` | "Devolver ao automático": pedidos de rota cancelada, ou tirados de uma rota, voltam para o despacho automático. Responde quantos mudaram; repetir é sucesso com 0. |

Atribuir e liberar **não** disparam tracking nem notificação ao cliente; isso só acontece no início da rota (fatia 3).

### Riscos e o que não cobre

- Aplicação no Supabase hospedado exige aprovação separada (`supabase db push` não é executado aqui).
- PGlite roda em conexão única: os testes cobrem regras, papéis e isolamento. As corridas reais entre conexões rodam no PostgreSQL 17 (`tests/sql/run-delivery-core.sh`, também no CI).
- `orders.status` duplica parte de `deliveries.status`; as RPCs mantêm os dois em sincronia.

## Fatia 3 — Execução da rota

Segue as regras do protótipo de ocorrências (`docs/delivery-occurrences-prototype.md`), agora no banco. O motoboy executa uma parada por vez; a loja decide as falhas; ninguém fica preso esperando.

### Mudanças de schema

- Prazo da loja para decidir uma falha: `restaurants.delivery_issue_timeout_minutes` (já existia no schema inicial, padrão 10). A fatia 3 tinha criado por engano uma coluna duplicada, `issue_decision_minutes`, removida pela migration `20261112230000_issue_decision_original_column.sql`.
- `route_deliveries.retry_queued_at`: fila de nova tentativa, separada da sequência planejada (que nunca muda depois do início).
- Tabela nova `delivery_attempts` (somente leitura pela API, RLS: membros da loja e o motoboy dono da rota). Cada tentativa registra resultado (DELIVERED/FAILED), motivo, relato, ator, horário, prazo de decisão e como a ocorrência foi fechada (RETRY, RETURN, CANCEL, TIMEOUT, OTHERS_FINISHED). Uma ocorrência aberta por entrega, no máximo. O `client_request_id` dela é a idempotência dos comandos do motoboy.
- Índice único `courier_locations (route_id, recorded_at)`: reenviar o mesmo lote de GPS não duplica pontos.

### Comandos do motoboy (só o motoboy dono da rota; outra rota → `RPM_ROUTE_NOT_FOUND`)

| RPC | Regra |
| --- | --- |
| `start_route(route, expected_version)` | PREPARING, liberação vigente (`RPM_PICKUP_NOT_RELEASED`), versão que o motoboy viu (`RPM_ROUTE_STALE`), turno AVAILABLE e vínculo ACTIVE. Rota e turno viram ON_ROUTE, entregas ON_ROUTE, pedidos DELIVERING; a primeira parada vira NEXT. Repetir devolve o estado. |
| `complete_delivery(request_id, route, delivery)` | Só a parada NEXT (senão `RPM_DELIVERY_STATE` com o status atual no `detail`, ex.: CANCELLED pela loja). Entrega e pedido DELIVERED; a próxima parada vira NEXT. |
| `report_delivery_failure(request_id, route, delivery, reason, notes)` | Só a NEXT. Motivos: CUSTOMER_NOT_FOUND, CUSTOMER_NOT_RESPONDING, ADDRESS_PROBLEM, OTHER (relato de 3–500 caracteres). Abre ocorrência com prazo e a rota segue. |
| `go_to_retry_now(route, delivery)` | "Ir agora" na lista da rota (migration `20270107120000`): uma entrega que a loja mandou tentar de novo passa na frente e vira NEXT; a que estava na vez volta para ON_ROUTE e é a próxima depois dela. Só vale para nova tentativa (`RPM_DELIVERY_NOT_RETRY` para as outras), com uma exceção para desfazer: a parada que a ordem normal daria é sempre aceita. A chegada já registrada na parada interrompida é zerada, e os avisos dela que ainda não saíram são apagados para sair na vez certa. Precisa de internet. Repetir é sucesso. |
| `arrive_at_store(route)` | RETURNING → COMPLETED. O turno volta a AVAILABLE com `available_since = agora` (fim da fila). Repetir é sucesso. Desde a migration `20261203120000`, a volta também fecha sozinha pelo GPS: ver "Chegada pelo GPS". |
| `record_courier_locations(route, points)` | Lote de 1–100 pontos `{latitude, longitude, accuracy?, recordedAt}` em rota ON_ROUTE/RETURNING/COMPLETED. Pontos fora da janela da rota (relógio do aparelho, sincronização atrasada) são descartados; repetidos, ignorados. A posição ao vivo só avança e só com a rota ativa. |

### Comandos da loja (membro ativo, inclusive OPERATOR)

| RPC | Regra |
| --- | --- |
| `decide_delivery_failure(restaurant, delivery, decision)` | RETRY (volta para a fila de nova tentativa, depois das primeiras tentativas restantes), RETURN ou CANCEL. Repetir a mesma decisão é sucesso; ocorrência já fechada por outra decisão, pelo prazo ou pelo fim da rota → `RPM_ISSUE_CLOSED` (motivo no `detail`). |
| `cancel_delivery_on_route(restaurant, delivery)` | Entrega ON_ROUTE, NEXT ou ATTEMPT_FAILED de rota em andamento. Fecha a ocorrência aberta com CANCEL. Repetir é sucesso. |
| `requeue_delivery(restaurant, delivery)` | RETURN_TO_STORE → WAITING (pedido volta a OPEN) só depois que o motoboy chegou (`RPM_DELIVERY_IN_TRANSIT` antes). Nunca é automático: a loja decide se despacha de novo, corrige com `update_order` ou cancela com `cancel_order`. |

### Progressão automática

- Sempre existe exatamente uma NEXT enquanto há algo a tentar: primeiras tentativas na ordem planejada, depois novas tentativas na ordem em que a loja decidiu. O motoboy pode adiantar uma nova tentativa com `go_to_retry_now`; depois dela a ordem segue a mesma.
- Quando nada resta, falhas sem decisão voltam para a loja (OTHERS_FINISHED) e rota e turno viram RETURNING. Vale também para falha na única ou última parada: o motoboy nunca fica esperando.
- **Prazo sem worker.** Não há agendador: todo comando que mexe na rota fecha antes as ocorrências vencidas (TIMEOUT). O prazo vence na fronteira exata, mesmo contra uma decisão que chega no mesmo instante. Como a rota só fica ON_ROUTE enquanto o motoboy ainda tem paradas, o próximo comando dele sempre resolve o vencido. Até lá, a tela da loja deve tratar ATTEMPT_FAILED com prazo passado como "voltando para a loja".
- Suspender o vínculo durante a rota não trava as entregas em andamento; o vínculo é exigido no início.

### Concorrência

Todo comando de execução trava `courier_shifts` → `routes` → entregas da rota (ordem de `id`), cada trava num statement próprio, e só depois confere o estado. Corridas cobertas no PostgreSQL 17: início × revogação da liberação, "Entregue" repetido ao mesmo tempo, conclusão × cancelamento pela loja, decisão da loja × fim da rota.

### Fora desta fatia

Disparo de link/notificação ao cliente no início (fatia 4 e depois), configuração do prazo pela tela, auditoria de eventos além de `delivery_attempts`, retenção do GPS e leitura agregada para o painel.

## Fatia 4 — Rastreamento público

O cliente abre `/acompanhar/<tracking_token>` sem login. O token (UUID aleatório, já existente em `deliveries`) é a única credencial, então a resposta só traz o necessário para aquela entrega.

### `get_tracking(token)` (anon e authenticated)

| Campo | Conteúdo |
| --- | --- |
| `status` | PREPARING (WAITING/ASSIGNED), ON_ROUTE, NEXT, ATTEMPT_FAILED, RETURNING_TO_STORE, DELIVERED ou CANCELLED |
| `restaurantName` | Nome da loja |
| `stopsBefore` | Paradas antes desta, na mesma ordem de execução da rota (primeiras tentativas, depois novas tentativas). Só com a entrega em rota |
| `courier` | Último ponto de GPS dos últimos 10 minutos, **só quando a entrega é NEXT** |
| `courierWay` | Caminho pelas ruas do motoboy até este cliente (`start`, `rest`), `seconds` e `meters` que faltam, **só junto com `courier`** e só se a loja já tem o caminho guardado. Cortado no banco: ver [route-paths.md](route-paths.md) |
| `destination` | Coordenadas do próprio pedido, só quando NEXT e se houver geocodificação |
| `issueReason` | Motivo da falha (sem o relato do motoboy), só em ATTEMPT_FAILED |
| `startedAt`, `deliveredAt` | Saída para entrega e conclusão |

**Nunca aparece:** nome, telefone, endereço ou observações de qualquer cliente; identidade, moto ou telefone do motoboy; outras paradas.

**Desvio consciente da arquitetura (seção 14):** a posição do motoboy não aparece enquanto ele faz outra entrega. Parado na porta de outro cliente, a posição revelaria aquele endereço. Até lá, a página mostra só "N entregas antes da sua".

**Validade:** entregue ou cancelada, o link responde por 24 h; em qualquer outro estado, por 7 dias desde o cadastro. Token vencido e token inexistente dão o mesmo `RPM_TRACKING_NOT_FOUND`, sem enumeração.

### A página `/acompanhar/<token>`

- **Arquivos:**
  - rota: `app/acompanhar/[token]/page.tsx`;
  - tela: `features/tracking/`;
  - textos e regras: `lib/tracking/view.ts`, com testes em `tests/unit/tracking-view.test.ts`.
- **Leitura:** chama `get_tracking` no navegador, com a chave pública. Um token com formato inválido nem chega a consultar o banco.
- **Atualização automática:**
  - a cada 15 s em rota, quando o cliente é o próximo e quando a entrega falhou;
  - a cada 30 s em preparo e quando o pedido voltou para a loja;
  - para quando a entrega termina, entregue ou cancelada.
  - Com a aba escondida, a página não consulta; volta a consultar quando a aba aparece de novo.
- **Sem conexão:** se a primeira leitura falhar, a página mostra "Tentar novamente". Depois de carregada, uma queda mantém o último status com o aviso "Sem conexão" e continua tentando a cada 15 s.
- **Mapa:** só quando o cliente é o próximo. É um mapa interativo do Mapbox GL (`mapbox-gl`, versão fixa) com o entregador e o endereço do próprio cliente, feito com o token público `NEXT_PUBLIC_MAPBOX_MAP_TOKEN`. A página manda só a origem do site como `Referer` (`strict-origin`), para o token poder ser restrito por URL sem expor o token do pedido (`docs/restaurant-address-geocoding.md`). Sem posição recente, a página mostra "Aguardando a posição do entregador".
  - **Movimento:** a cada leitura nova, o entregador desliza da posição anterior até a nova durante os 15 s até a próxima leitura, e parece andar sem parar. Leituras a mais de 2 km uma da outra (lacuna de GPS) e o modo "reduzir movimento" do aparelho saltam direto. Regras em `lib/tracking/motion.ts`.
  - **Custo:** o Mapbox cobra por mapa aberto, não por movimento. A página cria um único mapa por visita e só move os marcadores; a biblioteca só é baixada quando o cliente vira o próximo.
  - **Gestos:** com um dedo a página rola normalmente; mover o mapa pede dois dedos (ou Ctrl + rolagem no computador). Enquanto o cliente mexe no mapa, a página não reenquadra; 6 s depois que ele para, o mapa volta sozinho para o entregador e o endereço.
  - **Falhas:** sem WebGL ou com o token recusado, aparece "Mapa indisponível no momento." e o resto do acompanhamento continua.
  - As métricas de desempenho do Mapbox ficam desligadas; o evento de abertura do mapa, que o Mapbox usa para cobrança, continua.
- **Privacidade:** `referrer: no-referrer`, para o token não ir a outros sites, inclusive o Mapbox. Por isso o token público do mapa não pode ter restrição por URL (ela depende do referrer). `noindex`, para não aparecer em buscadores.
- **Fora desta versão:**
  - "Ativar notificações" (push), congelado até a simulação;
  - previsão de chegada.
- **Visual:** não existe frame aprovado no Figma para esta tela. Segue o design system e o raio atuais.

### Avisar o cliente — em aberto

Como o cliente fica sabendo que o pedido saiu e que ele é o próximo **ainda não está decidido**. Restrições já fixadas:

- O motoboy nunca recebe o telefone do cliente (um `wa.me` no celular dele exporia o número e o deixaria no WhatsApp pessoal).
- Web push não alcança iPhone sem instalar a página na tela de início, então não pode ser o único canal.
- Mandar cada aviso à mão pelo WhatsApp da loja dá trabalho demais para o balcão; não é o plano.

`lib/tracking/links.ts` (link público e mensagem `wa.me`) fica disponível, mas nenhuma tela depende dele. A decisão sai antes de ligar o painel e o app aos dados reais.

**Atualização:** o "saiu para entrega" passa a ser automático pela WhatsApp Cloud API (número de teste da Meta na simulação). Ver `docs/customer-notifications.md`. "Você é o próximo" continua em aberto.

## Leitura do motoboy sem o telefone do cliente

Antes, o motoboy com rota ativa lia a linha inteira de `orders` pela RLS, telefone incluído. Loja e motoboy usam o mesmo papel `authenticated`, então um grant por coluna não separa os dois. Agora:

- A policy `orders_select_allowed` admite só membros da loja.
- O app do motoboy lê a rota por `get_courier_route()`: rota ativa (PREPARING, ON_ROUTE ou RETURNING) ou `null`, com `routeId`, `status`, `version`, `nextDeliveryId`, `pickupReleasedAt`, `startedAt`, a loja (nome, telefone, endereço e coordenadas) e as paradas na ordem planejada (nome do cliente, endereço, complemento, bairro, referência, observações, coordenadas, prazo, status, tentativas e fila de nova tentativa). **Nenhum telefone de cliente.**
- `deliveries`, `routes` e `route_deliveries` continuam legíveis pelo motoboy dono da rota; nenhuma tem telefone.

Problema na porta passa pela loja: o motoboy registra a falha e a loja liga para o cliente.

## Fatia 5 — Painel da loja com dados reais

O `/dashboard` deixa de usar dados fictícios. O `/preview/operacao` continua com os cenários de demonstração.

### `get_operations_board(restaurant)` (membros da loja, inclusive OPERATOR)

Uma leitura só, num retrato consistente, a cada 5 s com a aba visível e logo depois de cada comando. É `stable`, não trava nada e não muda nada. Fora da loja, inativo, motoboy ou `anon`: `RPM_MEMBER_REQUIRED` (42501).

| Campo | Conteúdo |
| --- | --- |
| `restaurant` | Prazo padrão e tempo de resposta das ocorrências |
| `couriers` | Turnos abertos (PENDING, AVAILABLE, ON_ROUTE, RETURNING), na ordem da fila (`available_since`), com nome e se o vínculo está ativo |
| `routes` | Rotas ativas e as concluídas nas últimas 12 h enquanto o turno do motoboy segue aberto. Referência `R-n` pela ordem na loja, versão da composição, liberação, paradas na ordem planejada e fila de nova tentativa |
| `orders` | Entregas em aberto, as encerradas nas últimas 12 h e todas as das rotas mostradas. Referência da loja ou, sem ela, o número do pedido na loja. Inclui o telefone (a loja já o lê pela policy de `orders`) |
| `issues` | Falhas das rotas mostradas, abertas e decididas, com relato, prazo e quem decidiu |
| `serverNow` | Relógio do servidor, para a tela calcular prazos sem depender do relógio do computador |

Rotas canceladas não aparecem; as entregas delas voltam a aguardar.

### O que a tela faz

- **Comandos:** cadastrar pedido (`create_order`), aprovar ou recusar turno (`review_shift`), montar e editar rota (`create_route`, `update_route_composition` com a versão vista), liberar e cancelar a liberação, decidir ocorrência e cancelar entrega em rota. Cada comando recarrega o painel em seguida.
- **Idempotência:** se a rede cair no meio do cadastro de um pedido ou da criação de uma rota, repetir a mesma ação reaproveita o `request_id` e o banco devolve o que já criou, sem duplicar.
- **Conflitos:** erros `RPM_*` viram frases para o balcão (ex.: "A rota mudou em outro aparelho") e o painel recarrega.
- **Prazo das ocorrências:** sem agendador, uma ocorrência vencida continua aberta no banco até o próximo comando da rota. A tela já a mostra encerrada por prazo, com o pedido voltando para a loja, e não deixa mais decidir.
- **Sem conexão:** se a primeira leitura falhar, a tela oferece "Tentar novamente". Depois disso, uma queda mantém o último painel com o aviso "Sem conexão" e o painel tenta de novo sozinho.
- **Avisos vistos/fechados** ficam neste aparelho (`localStorage`), como o som.

### Fora desta fatia (escondido no painel real)

Montagem automática e sugestão de sequência (otimização congelada até a simulação), edição de prazo do pedido e do prazo padrão, tempo de resposta das ocorrências pela tela e visão simulada do motoboy. Cancelar rota em preparação, cancelar pedido e devolver à fila um pedido que voltou entraram depois (ver "Ações da loja que faltavam"). O endereço do pedido ainda é texto livre, sem geocodificação; sem coordenadas, o mapa do cliente mostra só o entregador.

## Fatia 6 — App do motoboy com dados reais

O app Android deixa a prévia de "Minha rota" e passa a usar o banco: pedir turno na loja, esperar na fila, executar a rota e voltar. A prévia com dados fictícios continua na tela de boas-vindas, para quem ainda não entrou.

### `get_courier_home()` (o próprio motoboy)

Uma leitura só, `stable`, a cada 15 s com o app aberto e logo depois de cada comando. Sem perfil de motoboy: `RPM_COURIER_REQUIRED` (42501); `anon` não executa.

| Campo | Conteúdo |
| --- | --- |
| `stores` | Lojas ativas com vínculo ACTIVE ou PENDING, com o id que `request_shift` recebe. `list_my_establishments()` devolve o id do vínculo, não o da loja |
| `shift` | O turno aberto, com o nome da loja e a posição na fila: só para AVAILABLE sem rota em preparação, contando os disponíveis da mesma loja na ordem do painel (`available_since`) |
| `route` | Exatamente o que `get_courier_route()` devolve: a rota ativa, sem telefone de cliente |
| `serverNow` | Relógio do servidor |

### O que o app faz

- **Turno:** "Cheguei · pedir turno" (`request_shift`), aguardar a aprovação, ver a posição na fila, cancelar o pedido ou encerrar o turno (`end_shift`).
- **Rota:** aguarda a liberação da retirada; "Iniciar rota" (`start_route` com a versão vista) e, em seguida, chama `dispatch-notifications` para o aviso "saiu para entrega". Sem a função publicada, a chamada falha em silêncio e a rota segue.
- **Parada atual:** pedido, cliente, endereço, complemento, bairro, prazo, tentativa e observações; navegação pelo app de mapas instalado (coordenadas quando existem, senão o endereço escrito).
- **Deslizar para confirmar:** "Iniciar rota", "Entregue" (`complete_delivery`) e "Cheguei na loja" só acontecem deslizando até o fim; tocar ou soltar no meio não faz nada. Com leitor de tela, o toque duplo aciona a mesma ação. "Encerrar turno" é um link discreto com confirmação. **Não consegui entregar** abre no próprio cartão o motivo e, em "Outro motivo", um relato de 3 a 500 caracteres (`report_delivery_failure`).
- **Volta:** "Volte para a loja", com o resumo da rota e a navegação até a loja. Com a localização ligada, o motoboy entra na fila sozinho ao chegar (ver "Chegada pelo GPS"). Sem localização, o deslize "Cheguei na loja" (`arrive_at_store`) devolve o motoboy ao fim da fila.
- **Ligar para a loja** abre o discador com o telefone da loja. O app nunca recebe o telefone do cliente.
- **Rota na rua fixa:** em rota e voltando para a loja, a parada atual e as ações ficam paradas na tela. A lista de paradas e "Ligar para a loja" ficam numa aba no rodapé ("Entregas da rota · 1 entregue de 3"), que sobe até três quartos da tela ao puxar ou tocar. Só com letra muito grande, quando a parada não cabe, a parte de cima rola.
- **Esperando na fila:** a posição bem grande, quantos estão na frente e há quanto tempo espera, com um desenho da loja (nome inteiro na placa) e dos motoboys na fila. Embaixo, uma linha só para os avisos: "Pode guardar o celular" quando está tudo ligado, ou o primeiro item desligado com "Resolver". Depois, entregas de hoje, valor das entregas e encosta; tocar abre Ganhos.
- **Menu:** cada parte tem a própria página, com a seta de volta para o Início. Ícone, nome e uma linha curta; a explicação fica no "?". Ganhos mostra a semana em barras e abre cada dia; Avisos e permissões diz primeiro se o celular vai tocar. A aparência tem Claro, Escuro e Celular (igual ao aparelho).
- **Repetição segura:** "Entregue" e "Não consegui entregar" guardam o `request_id` até dar certo; repetir depois de uma queda reaproveita o mesmo id e o banco não aplica duas vezes.
- **Sessão:** o app renova o token de acesso uma vez quando o banco o recusa por expiração; renovação recusada volta ao login. Login e comandos de rota compartilham uma trava, então nunca renovam a sessão ao mesmo tempo.
- **Sem conexão:** a primeira leitura oferece "Tentar novamente"; depois, uma queda mantém a última tela com o aviso "Sem conexão".

### Fora desta fatia

GPS e avisos com o celular no bolso: fatia 7. Sem notificações push: com o processo do app encerrado, nada avisa até abrir.

## Fatia 7 — Turno no bolso: avisos e GPS

O motoboy espera na loja com o celular no bolso. Um serviço em primeiro plano acompanha o turno aberto, sem banco novo.

### O que o serviço faz

- **Quando roda:** do pedido de turno até o fim do turno. O app o inicia ao ver um turno aberto (o Android só deixa iniciar com o app visível) e o encerra ao ver o turno fechado, ao sair da conta ou com a sessão expirada.
- **Notificação fixa "Em turno · loja":** mostra "Aguardando aprovação", "2º da fila", "Rota pronta para retirada", "Rota em andamento · localização ativa" ou "Voltando para a loja". Nunca mostra dado de cliente.
- **Avisos com som** (canal "Avisos da loja"), um por momento: turno aprovado, você é o próximo da fila, rota pronta para retirada. A primeira leitura depois de iniciar não avisa nada: o motoboy acabou de ver aquela tela.
- **Leitura:** `get_courier_home()` a cada 30 s esperando e a cada 15 s na rota.
- **GPS só com a rota em andamento** (ON_ROUTE e RETURNING): pontos a cada 5 s ou 10 m, enviados em lotes de até 100 por `record_courier_locations`. Sem sinal, os pontos esperam (até 1.000, os mais antigos saem primeiro). Rota encerrada ou pontos recusados: descartados. Na fila, nenhuma localização é lida.

### Permissões

- **Notificações** (Android 13+): pedidas ao tocar "Cheguei · pedir turno". Recusar não impede o turno; só não toca o aviso.
- **Localização "durante o uso"**, precisa ou aproximada: pedida ao deslizar "Iniciar rota". Recusar não impede a rota; a tela avisa "Localização desligada: o cliente que é o próximo não vê você no mapa" com "Permitir localização". Nunca a localização em segundo plano.
- **Tipos do serviço:** `specialUse` esperando na fila (Android 14+), `location` só durante a rota.

### Limites

- Se o Android encerrar o processo do app, o serviço não volta sozinho: volta ao abrir o app. Pontos ainda não enviados se perdem.
- `specialUse` serve para o APK da simulação; para publicar na Play Store, os avisos da fila devem migrar para push.
- Consumo de bateria: leitura a cada 30 s com a tela apagada durante o turno; GPS só na rota.

## Fatia 8 — Ganhos do motoboy

Cada loja define uma **taxa de encosta** por dia e um **valor fixo por entrega**. O motoboy vê no topo do app, durante o turno, quanto tem a receber hoje; a loja vê o acerto do dia por motoboy.

### Regras

- **Encosta:** uma vez por dia por loja, com o valor da loja quando ela aprovou o **primeiro** turno do dia. Um segundo turno no mesmo dia não paga outra encosta.
- **Entrega:** só entregas concluídas (`DELIVERED`), com o valor da loja no momento da conclusão. Tentativa sem sucesso, devolução e cancelamento não pagam.
- **Valores congelados:** a encosta é copiada para o turno na aprovação (`courier_shifts.shift_fee_cents`) e o valor da entrega para a tentativa concluída (`delivery_attempts.courier_fee_cents`), por gatilhos. Mudar as taxas não altera o que já foi ganho. Linhas anteriores a esta fatia contam R$ 0.
- **Dia:** de meia-noite a meia-noite em `America/Sao_Paulo`.
- **Limites:** de R$ 0 a R$ 1.000 por taxa, em centavos. Sem taxa definida, vale R$ 0.

### Comandos e leituras

| RPC | Quem | O que faz |
| --- | --- | --- |
| `set_courier_pay(restaurant, shift_fee_cents, delivery_fee_cents)` | dono ou gerente | Muda as taxas da loja. Operador ou outra loja: `RPM_MANAGER_REQUIRED` (42501); valor fora do limite: `RPM_PAY_FIELDS` (22023). |
| `get_courier_pay(restaurant, day?)` | membro ativo, inclusive OPERATOR | Taxas atuais, se quem lê pode editar, e o acerto do dia (hoje por padrão): por motoboy, entregas, encosta, valor das entregas e total. |
| `get_courier_history(days = 30)` | o próprio motoboy | Os dias com ganho, do mais novo ao mais antigo, por loja. De 1 a 90 dias (`RPM_HISTORY_FIELDS`). |
| `get_courier_home()` | o próprio motoboy | Agora traz `today`: entregas, encosta, valor das entregas e total de hoje, somando as lojas. |

### Nas telas

- **Painel:** "Pagamentos", na área de Motoboys, abre as taxas (editáveis por dono e gerente) e o acerto do dia, com troca de data e total do dia.
- **App:** um botão escuro ("R$ 51,00 ▾") no centro da linha fixa do topo, entre o símbolo do RpmDelivery e "Sair", com o valor a receber hoje. Só aparece com turno aberto, inclusive durante a rota. Tocar abre o histórico dos últimos 30 dias; os dias anteriores só são lidos nesse momento. A leitura a cada 15 s traz apenas os totais de hoje.

### Fora desta fatia

Marcar como pago, adiantamentos, taxa por distância ou por bairro, e gorjetas.

## Ações da loja que faltavam no painel

Comandos que já existiam no banco (fatias 1 a 3) e agora têm botão no `/dashboard`. Sem migration.

- **Cancelar pedido** (`cancel_order`): botão "Cancelar" em cada pedido aguardando despacho. Pede confirmação. Pedido que já saiu da fila: "Esse pedido está com um motoboy ou já foi encerrado".
- **Cancelar rota em preparação** (`cancel_route`): "Cancelar rota" no cartão da rota, com confirmação. Os pedidos voltam a aguardar e o motoboy volta para a fila; uma retirada liberada é desfeita. Com o despacho automático ligado, o quadro traz esses pedidos, e os que a loja tirou de uma rota não iniciada, em `autoDispatchHeld`: o painel não monta rota com eles sozinho (nem os encaixa em outra) e mostra "fora do automático" com o botão "Devolver ao automático". "Sugerir rotas" e a montagem à mão continuam valendo para eles.
- **Devolver à fila** (`requeue_delivery`): a seção "Voltaram para a loja", abaixo dos pedidos, lista os pedidos que o motoboy trouxe de volta. Com a rota encerrada, "Devolver à fila" põe o pedido de novo em despacho; com o motoboy ainda na rua, aparece "Volta com o motoboy". "Editar" e "Cancelar" ficam ao lado: o pedido editado continua ali até a loja devolver à fila (migration 20270109120000).
- O rótulo "— simulação" saiu do cancelamento de entrega em rota no painel real.

## Endereço do pedido com localização

No `/dashboard`, o campo "Endereço" do "Novo pedido" usa a mesma busca do cadastro da loja (`/api/geocoding/suggest` e `/resolve`, Mapbox no servidor). Escolher um endereço da lista envia `p_latitude`, `p_longitude`, `p_address_provider = 'mapbox'` e `p_address_provider_id` para `create_order`, e o cliente que é o próximo vê a casa no mapa do acompanhamento. A busca nunca bloqueia o pedido: sem escolher (endereço não encontrado ou busca fora do ar), o pedido é salvo só com o texto, como antes. Editar o endereço depois de escolher apaga a localização. Sem migration: `create_order` já aceitava as coordenadas desde a fatia 1.

Ajustes depois do primeiro teste no celular (2026-11-18):

- **Busca a partir do nome da rua.** As sugestões trazem ruas (sem número) além de endereços completos. Escolher uma rua não confirma nada: o campo vira "Rua X, ", com o cursor no fim, e pede o número; com o número, a lista mostra o endereço da casa. Só um endereço com número é confirmado (`resolve` busca apenas `address`).
- **Perto da loja primeiro.** O servidor lê a localização da loja do usuário (`restaurants`, com o token dele, então o RLS limita às suas lojas) e manda como `proximity` ao Mapbox. Sem isso, "Rua Jovino" listava ruas do país inteiro. Sem loja ainda (cadastro) ou se a leitura falhar, a busca segue sem esse viés.
- **Bairro preenchido sozinho.** O Mapbox quase nunca tem o bairro de endereços brasileiros; o servidor consulta o ViaCEP (gratuito, sem chave, só recebe CEP ou cidade + rua, nunca dados do cliente): primeiro pelo CEP completo, senão pela rua na cidade, e só usa o bairro se a rua inteira estiver em um só. A loja pode trocar o bairro; ele só é sobrescrito se o campo estiver vazio ou com o valor que a busca pôs. Falha do ViaCEP deixa o campo para a loja.
- **"Nº do pedido".** O antigo "Número / referência" era o número do pedido (cupom/app), não o da casa; o rótulo agora diz isso.

## Convite da loja dentro do app do motoboy

Antes, o QR Code do convite abria o site e o app só dizia "Nenhuma loja aprovada". Agora o vínculo é pedido no próprio app, com a conta já logada:

- **Câmera do celular.** O link do convite (`https://rpmdelivery.vercel.app/convite#c=…`) é um App Link do app: `public/.well-known/assetlinks.json` autoriza o pacote `com.rpmdelivery.courier.demo` assinado com a chave de debug do PC de desenvolvimento (só a impressão digital pública). Outro PC, chave de release ou a Play Store pedem outra impressão digital nesse arquivo. Sem o app, o link continua abrindo o site como antes.
- **Dentro do app.** "Ler QR Code do convite" abre a câmera numa folha de 75% da tela (CameraX + ML Kit com o modelo de QR embutido, sem download e sem enviar imagens). "Digitar o código do convite" aceita os 20 caracteres com ou sem hífens. Com loja já aprovada, "Ler convite de outra loja" fica como link discreto.
- **O pedido.** O app usa os mesmos RPCs do site: `inspect_courier_invite` mostra o nome da loja, só "Pedir vínculo" chama `request_courier_membership` (idempotente no servidor). O código fica só na memória: nunca na tela, em logs ou salvo. Um convite aberto antes do login espera a conta e o cadastro completo.
- Nenhuma migration.

## Menu lateral do app do motoboy

O topo do app tem ☰ à esquerda e, com turno aberto, a pílula de ganhos no centro. O "Sair" foi para o menu. O menu abre só pelo ☰: abrir deslizando pela borda brigaria com os deslizes de confirmação da rota. Aberto, fecha com um deslize, um toque fora ou o voltar.

- **Topo do menu:** símbolo, nome, moto · placa e "Em turno · Loja" com turno aberto.
- **Início:** acompanha o momento do motoboy. Sem loja aprovada mostra o convite, sem turno mostra as lojas com "Cheguei · pedir turno", com turno mostra a fila e em rota mostra a rota.
- **Estabelecimentos:** vínculos aprovados e aguardando, além de ler ou digitar o convite de outra loja. Telefone e endereço da loja e vínculos recusados ficaram de fora, porque `get_courier_home` não traz isso e exigiria migration.
- **Ganhos:** o histórico de 30 dias, o mesmo aberto pela pílula.
- **Meu cadastro:** só para leitura, porque o servidor preserva os dados já salvos.
- **Avisos e permissões:** notificações, localização e bateria, as mesmas verificações da fila.
- **Ajuda:** respostas curtas para as dúvidas comuns.
- **Relatar erro ou sugestão (1.0.18):** mensagem para a RPM, não para a loja. Veja [platform-admin.md](platform-admin.md).
- **Sair:** pede confirmação. Com turno aberto, avisa que o turno continua na loja.

O voltar de qualquer parte do menu leva ao Início. Um convite lido de qualquer lugar abre no Início. Sem migration.

## Ajustes do primeiro teste no celular do motoboy (2026-11-20)

- **Navegação pelo endereço escrito.** "Abrir navegação" mandava só as coordenadas do Mapbox (`geo:lat,lng`). O Google Maps marcava o ponto e escrevia embaixo o endereço que *ele* acha que fica ali, muitas vezes outra rua ou outro número, porque em Itatiba o ponto do Mapbox é aproximado. Agora vai o texto: rua e número, bairro, cidade e CEP, e o Maps ou o Waze acha a casa com os dados deles. As coordenadas continuam no nosso mapa do cliente e só entram na navegação quando não há texto.
- **Bateria.** O texto agora diz "Uso de bateria · restrito / sem restrição". O antigo "Economia de bateria · desligado" parecia bom e não era. "Ativar" abre a janela do Android que libera só este app (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`), em vez da lista de todos os apps. Antes de publicar na Play Store, rever a política dessa permissão.
- **Botão sobre o mapa.** É opcional e fica em Avisos e permissões, usando a permissão "sobrepor outros apps". Em rota, com o app em segundo plano, aparece um botão redondo com o símbolo sobre os outros apps; ele pode ser arrastado, e um toque volta para o app. Some ao voltar para o app, no fim da rota ou ao sair da conta. Não mostra dados de cliente.
- **Lista de entregas legível.** O nome agora é título e o endereço aparece em tamanho de texto normal. A barra que puxa de baixo ficou um pouco mais alta.
- **"Cheguei na loja" sem espera.** O servidor já registrava na hora. A espera vinha do app: o envio de GPS e os comandos usavam a mesma fila, e com sinal fraco a chegada esperava o GPS. O GPS agora vai por fora dessa fila. Se o token expirar, os pontos esperam o próximo envio, sem renovar nem apagar a sessão por conta própria. O deslize fica no fim com ✓ e "Registrando chegada…" (ou "Confirmando entrega…", "Iniciando a rota…") até a resposta.
- **Transição entre entregas.** Ao confirmar, a entrega sai para a esquerda, no sentido do dedo, e a próxima entra pela direita, em 0,32 s, com vibração de confirmação. Com "remover animações" ligado no celular, a troca é sem movimento.

## Dados da loja e distância nos deslizes (migration 20261120120000)

**Dados da loja** (`/loja`, link "Dados da loja" no topo do painel). Dono e gerente alteram nome, celular e endereço; o operador só consulta. O endereço só muda para um endereço escolhido na lista, que já vem com o ponto no mapa. Comando: `update_restaurant_profile(restaurant, name, phone, [address, lat, lng, provider, provider_id])`, com recusas `RPM_STORE_MANAGER_REQUIRED`, `RPM_STORE_FIELDS`, `RPM_STORE_PHONE` e `RPM_STORE_ADDRESS`. Antes não havia como trocar o endereço depois do cadastro.

**Distância.** O app manda a posição do celular junto com "entregue" e "cheguei na loja". A posição precisa ser de no máximo 2 minutos atrás e não pode vir de um app de GPS falso. O banco calcula a distância (haversine, sem PostGIS e sem API paga) e compara com 300 m, descontando a precisão do GPS até 100 m. O raio é largo porque o ponto do Mapbox erra algumas casas em Itatiba e o GPS urbano oscila de 10 a 50 m.

- **Entregue a mais de 300 m:** o banco recusa com `RPM_FAR_FROM_ADDRESS <metros>` e nada é aplicado. O app pergunta "Você está longe do endereço". Se o motoboy confirmar, o mesmo pedido de entrega vai de novo com `p_confirm_far`. A tentativa guarda `distance_meters` e `far_from_address`, e o painel mostra "! Entregue a 1,2 km do endereço" na rota, com um resumo no topo de Rotas.
- **Sem posição do app** (versão antiga, sem permissão ou sem leitura recente): nunca bloqueia. A distância é medida pelo último ponto de GPS da rota (até 2 min). Se der mais de 300 m, a entrega fica marcada para a loja do mesmo jeito.
- **Pedido sem ponto no mapa** (salvo sem escolher na lista): não há o que comparar.
- **Cheguei na loja a mais de 300 m:** recusado com `RPM_FAR_FROM_STORE <metros>`. O app mostra a distância. Sem posição, ou com a loja sem ponto no mapa, funciona como antes.
- Os comandos antigos viraram `private.complete_delivery_core` e `private.arrive_at_store_core`, sem acesso pela API. Os públicos novos aceitam os parâmetros antigos, então o app instalado continua funcionando. `get_operations_board` ganhou `farDeliveries`, das últimas 12 horas.
- Pontos de GPS falso são descartados também no envio contínuo da rota.

**Menu da loja (painel).** O canto da conta virou o botão "Nome da loja ☰", que abre um menu pela direita. O menu é uma janela nativa: o foco fica dentro, e ele fecha com Esc ou com um toque fora. Itens:
- Central de despacho
- Motoboys e convites
- Pagamentos dos motoboys (a mesma janela de antes)
- Dados da loja
- Sair, que pede confirmação

Pendências, Acompanhar rotas e som continuam no topo. Os atalhos "Convites e vínculos" e "Pagamentos" do painel de Motoboys continuam onde estão.

## Painel fixo em 4 colunas (migration 20261121120000)

- **Computador (≥1100 px):** a tela ocupa a altura da janela, a página não rola mais e cada coluna rola por dentro. As colunas são Aguardando despacho, Montagem de rota, **Rotas** e Motoboys. O título grande "Central de operações" saiu (o topo já diz "Central de despacho"; o título continua para leitores de tela), e o "+ Novo pedido" foi para o cabeçalho de Aguardando despacho. No celular continuam as abas, com o "+ Novo pedido" acima delas.
- **Coluna Rotas:** a ordem é rotas aguardando liberação, depois prontas para retirada, em rota e voltando. As concluídas ficam recolhidas em "Concluídas hoje · N". A rota nova aparece no topo, com borda destacada e o botão **Liberar retirada** grande logo abaixo do nome do motoboy. "Cancelar liberação" fica no mesmo lugar, então o foco do teclado não se perde.
- **Card da rota:** cada pedido ocupa uma linha, com o status à direita. O prazo só aparece enquanto o pedido está em jogo. O total mostra "N entregues · N devolvidos".
- **Status por rota:** `get_operations_board` ganhou `routeOutcomes`, que diz o que aconteceu com cada pedido em cada rota (`DELIVERED`, `RETURNED`, `CANCELLED`). Antes, um pedido devolvido na R-1 e entregue na R-2 aparecia como "Entregue" nas duas. Um pedido conta como devolvido numa rota quando ela terminou sem entregá-lo, quando ele voltou para a fila ou quando outra rota em andamento o levou. A regra não compara horários.
- **Motoboys com cor:** cada status vira uma etiqueta colorida, e a linha do motoboy ganha uma faixa da mesma cor à esquerda. Disponível é verde, Reservado âmbar, Em rota azul, Retornando roxo e Turno pendente laranja. O texto continua escrito, então a cor nunca é o único sinal.
- **Botões do topo:** no computador, "+ Novo pedido" fica na barra do topo, ao lado de "Central de despacho", que encurta se faltar espaço. Na demonstração, "Montagem automática" fica no cabeçalho da Montagem. No celular, os dois ficam acima das abas.

## Acompanhar rotas, Motoboys compacto e bairro ao trocar o endereço

- **Acompanhar rotas** (botão no topo): abre uma tela por cima do painel com cada rota na rua (em rota ou voltando). Cada card mostra o motoboy, há quanto tempo saiu (`startedAt`, que o quadro já enviava), "N de M entregues" com uma barra de progresso e os pedidos em ordem:
  - ✓ entregue, com o aviso de distância quando for o caso;
  - ● próxima, com o prazo;
  - ○ ainda na rota;
  - ! ocorrência, com o botão "Decidir", que fecha a tela e abre a Central.

  Embaixo vem a lista das rotas aguardando retirada. Esta tela não tem mapa nem migration. O horário exato de cada entrega e o mini mapa ficam para depois.
- **Motoboys compacto:** uma linha por motoboy, com posição na fila (1º, 2º…), nome e a etiqueta colorida do status. A cor fica só na etiqueta. "Aprovar/Recusar" aparece numa segunda linha só para turno pendente. Cabem uns 15 motoboys sem rolar.
- **Bairro:** o bairro preenchido pela busca acompanha o endereço. Muda quando o endereço muda e fica vazio quando o novo endereço não tem bairro encontrado. Antes, ficava o bairro da rua anterior. Um bairro digitado pela loja nunca é sobrescrito.

## A loja sempre decide, mini mapa, horários e link de acompanhamento (migrations 20261121180000 e 20261121190000)

- **A loja sempre decide a ocorrência, também na última entrega.** Antes, quando a falha era na última entrega que restava, a rota fechava a ocorrência sozinha (`OTHERS_FINISHED`) e o motoboy voltava. Agora `private.advance_route` só manda a rota voltar quando não há ocorrência aberta. Enquanto houver, a rota fica na rua e o app diz "A loja está decidindo… Se ela não decidir em 10 minutos, você volta com o pedido".
  - **Quem decide:** a loja, com Tentar de novo (vira a próxima), Devolver ou Cancelar. Ou o prazo: ao vencer, fecha como `TIMEOUT`, o pedido volta para a loja e a rota retorna.
  - **Como o prazo é cobrado:** pelo comando novo `settle_courier_route(route)`. O app do motoboy chama esse comando a cada leitura enquanto espera, inclusive pelo serviço do turno com o celular no bolso. Antes do prazo ele não muda nada.
  - **App antigo:** a versão sem esse comando só sai da espera quando a loja decide.
  - **Concorrência no PostgreSQL 17 (corrida 10):** com o motoboy terminando a última outra entrega enquanto a loja decide, a decisão espera a vez e é aceita, e só então a rota volta.
- **Mini mapa em "Acompanhar rotas".** Mostra a loja, cada motoboy na rua (marcador com o número da rota, pelo GPS dos últimos 15 min) e a próxima entrega de cada rota (pino com o nº do pedido). O mapa só existe enquanto a tela está aberta, porque a Mapbox cobra por mapa criado. Ele aparece quando há posição ou pino para mostrar.
- **Horário de cada entrega:** "Entregue às 10:25", vindo de `routeOutcomes.at`.
- **Copiar link de acompanhamento:** o botão fica em cada pedido aguardando despacho e em cada entrega ainda na rota, dentro de "Acompanhar rotas". Ele copia `…/acompanhar/<token>` para a loja mandar à mão, por exemplo no WhatsApp, enquanto o envio automático não estiver ativo. Sem acesso à área de transferência, o link aparece num campo para copiar.
- **Quadro:** `get_operations_board` ganhou `routePositions`, `trackingTokens`, `storeLocation` e `routeOutcomes[].at`. O quadro é só da loja: o motoboy nunca lê os links nem os telefones dos clientes.

## Chegada pelo GPS (migration 20261203120000)

Antes, o motoboy só voltava para a fila quando deslizava "Cheguei na loja", e entrava no fim da fila na hora do deslize. Quem esquecia de deslizar perdia a vez.

**Como funciona:**
- Na volta para a loja (rota `RETURNING`), o app continua mandando o GPS (`record_courier_locations`).
- O **primeiro ponto da volta** a até **100 m** do pino da loja, com precisão de **50 m ou melhor**, fecha a rota sozinho (`private.store_arrival_at` e `private.finish_return`). Pontos sem precisão contam, porque versões antigas do app não mandavam.
- O motoboy volta para a fila **na hora em que o GPS o viu na loja** (`available_since` = hora do ponto), não na hora em que alguém percebeu. Entre dois motoboys, quem chegou primeiro fica na frente.
- `routes.arrival_source` guarda como a volta terminou: `GPS` ou `BUTTON`.
- O app lê a rota a cada 15 s. Quando a volta some sem deslize, ele avisa: "Chegada na loja registrada pela localização. Você voltou para a fila."

**O que não conta:**
- Ponto de **antes** da volta. Por exemplo, o motoboy passando em frente à loja entre duas entregas.
- Ponto com sinal ruim, com precisão pior que 50 m.
- Loja **sem pino** no mapa: nunca fecha sozinha.

**O deslize continua:**
- Serve para o celular com a localização desligada ou sem sinal, e funciona como antes, com a regra dos 300 m.
- Se o GPS já tinha visto o motoboy na loja (um lote que chegou atrasado, por exemplo), a vez conta da hora do GPS.
- Deslizar depois da chegada automática não dá erro e não muda nada.

**Concorrência:** o fechamento pelo GPS pega as mesmas travas da rota que o deslize (`private.lock_route_execution`) e confere de novo se a rota ainda está voltando. Assim, GPS e deslize ao mesmo tempo fecham a rota uma vez só. As travas só são pegas quando há um ponto na loja; os outros lotes de GPS não esperam por nada.

## Fila por chegada na loja (migration 20261208120000)

Antes, a loja aprovava o turno e o motoboy já entrava na fila, mesmo em casa. Agora pedir turno e a aprovação podem acontecer de qualquer lugar ("vou trabalhar hoje"), mas **a fila começa na loja**.

**Como funciona:**
- **Aprovado:** o turno fica `AVAILABLE` com `courier_shifts.arrived_at` vazio. O app mostra "Turno aprovado · A caminho" e o painel mostra "A caminho", sem posição na fila e fora da escolha de motoboy para a rota.
- **Chegada pelo GPS:** no caminho, o serviço do turno lê a localização **só no celular**, sem mandar os pontos para ninguém. Quando o celular fica a até **100 m** do pino da loja, com precisão de **50 m ou melhor** (a mesma regra da volta da rota), o app chama `arrive_for_shift(..., p_auto => true)`. O banco confere a mesma regra (`RPM_NOT_AT_STORE` se discordar) e põe o motoboy no fim da fila.
- **Deslize "Cheguei na loja":** para o celular sem localização. Com posição a mais de 300 m, `RPM_FAR_FROM_STORE <metros>`; sem posição, aceito.
- **"Chegou" no painel:** `mark_shift_arrived(restaurant, shift)`, para qualquer membro da loja. Cobre o celular sem GPS e o app antigo.
- **A fila conta da chegada:** `available_since` = `arrived_at`. `arrival_source` guarda como foi: `GPS`, `BUTTON`, `STORE`, `NO_PIN`, `ROUTE` ou `BEFORE`.
- **Avisos no celular:** a aprovação diz "Venha para a loja: você entra na fila ao chegar". A chegada toca "Chegada registrada · Você entrou na fila: 3º" (ou "Você é o próximo da fila", se for o primeiro).

**Casos especiais:**
- **Loja sem pino:** não tem como saber a chegada, então a aprovação põe na fila na hora, como antes (`NO_PIN`).
- **Rota montada antes da chegada:** a loja pode montar a rota de quem está a caminho; quando a rota começa, a chegada é registrada (`ROUTE`).
- **Turnos abertos antes da migration:** continuam na fila (`BEFORE`).
- **Sair de perto da loja não tira da fila:** isso exigiria o GPS ligado o tempo todo. Fica para depois.
- **Encosta:** continua registrada na aprovação, como antes. Quem é aprovado e encerra o turno sem chegar ainda conta a encosta (a revisar).

**Android:** a localização do caminho só começa com o app aberto (o Android não deixa ligar a localização em segundo plano). O motoboy que recebe "Turno aprovado" com o celular no bolso começa a ser acompanhado quando abrir o app.

**Quadro:** `get_operations_board` ganhou `shiftArrivals` (`shiftId`, `arrivedAt`). `get_courier_home().shift` ganhou `arrivedAt`; a posição na fila só existe depois da chegada.

**Implantação:** aplicar a migration **junto** com a publicação do app novo. Com a migration e o app 1.0.0, o motoboy aprovado fica "a caminho" até a loja tocar em "Chegou".

## Celular do motoboy sem bateria: a loja pula as etapas (migration 20261223120000)

O celular do motoboy descarregou: ele deixa o celular carregando na loja e sai com as notinhas, como antes do app. O painel faz o que o app faria. Nada muda para quem está com o celular.

**Em "Acompanhar rotas":**
- **Rota em preparação → "Celular sem bateria? Marcar saída":** `store_start_route(restaurant, route)`. Mesmas regras do "Iniciar rota" (`start_route`): turno disponível, vínculo ativo e pedidos ainda atribuídos. Se a retirada não foi liberada, ela é liberada junto, em nome de quem tocou. Repetir depois do início não muda nada.
- **Entrega na rua → "Mais ações" → "Marcar entregue #pedido":** `store_complete_delivery(restaurant, request_id, route, delivery)`. Vale para **qualquer** entrega ainda pela frente, em qualquer ordem, porque o motoboy conta para a loja quais deram certo. Não tem conferência de distância, porque não há celular. O `request_id` torna a repetição segura.
- **Voltando → "Marcar chegada na loja":** o `mark_route_arrived` que já existia, agora também no cartão da rota.

**O resto segue como pelo app:**
- os clientes recebem os avisos;
- o iFood recebe as etapas;
- a taxa por entrega conta para o motoboy;
- o fechamento do dia soma tudo.

Quando o celular volta, o app mostra a rota como a loja deixou. Fica registrado quem fez: `routes.started_by_store` e `delivery_attempts.by_store`, e o `reported_by` é o membro da loja.

**Pedido do iFood com código:** se o iFood pediu o código do cliente e ainda não aceitou nenhum, a loja não marca a entrega (`RPM_IFOOD_CODE_REQUIRED`). Marcar deixaria o pedido "entrega pendente" no iFood, e só o app envia o código. A parada fica na rota até o motoboy digitar o código no app.

**Erros:** `RPM_MEMBER_REQUIRED`, `RPM_ROUTE_NOT_FOUND`, `RPM_ROUTE_STATE`, `RPM_DELIVERY_STATE`, `RPM_DELIVERY_NOT_FOUND`, `RPM_IFOOD_CODE_REQUIRED` e, no início, os mesmos do `start_route`.

**Implantação:** a migration só acrescenta funções e duas colunas com valor padrão. O app do motoboy não muda.

## Itens do pedido na porta do cliente (migration 20261224120000)

O motoboy esquecia um item (o refrigerante, por exemplo) e só descobria depois de sair. Agora, ao chegar no cliente, os itens do pedido aparecem grandes na tela, para ele conferir com o cliente antes de entregar.

**De onde vêm os itens (só quando o pedido já traz a lista):**
- **iFood:** `orderToImport` (`supabase/functions/_shared/ifood.ts`, usado pelo `ifood-sync` e pelo `ifood-webhook`) lê `items[]` do pedido: nome, quantidade, `options[]`/`subItems[]` (viram "2x Bacon" quando a quantidade passa de 1) e `observations` ("Obs.: ..."). Os nomes dos campos da API de Logística não foram confirmados num pedido real, então a leitura é tolerante: o que não dá para ler fica de fora.
- **Impressora:** o programa da impressora lê a seção de itens do cupom (`readReceiptItems`, em `features/operations/order-items.ts`): começa em "ITENS DO PEDIDO", "ITENS", "PRODUTOS" ou "QTD DESCRIÇÃO" e para em subtotal, total, resumo, pagamento, cliente ou endereço. Cada item é "2x Nome" ou "2 Nome", sem o preço. Linhas recuadas, ou com "+" e "-", viram detalhes do item de cima. Uma segunda via sem a lista mantém os itens da primeira.
- **Pedido digitado no painel:** sem itens, e nada aparece para o motoboy.

**Banco:**
- `orders.items jsonb`: nulo, ou de 1 a 60 itens `{quantity, name, details[]}`.
- `private.clean_order_items` limpa o que chega: nome até 120 caracteres, quantidade de 1 a 99, até 12 detalhes de até 160 caracteres, sem caracteres de controle.
- `import_order(..., p_items jsonb default null)` grava os itens só ao criar o pedido; reimportar não muda a lista. `ifood_import_order` repassa `p_order->'p_items'`.
- `get_courier_route()` devolve `items` em cada parada.

**No app do motoboy (1.0.13):**
- Ao chegar (deslizando "Deslize ao chegar no cliente" ou pelo GPS), a lista **abre uma vez**, com uma vibração: "Confira com o cliente", "#pedido · cliente · N itens".
- **"Conferi com o cliente"** fecha a lista. O próximo passo é deslizar para confirmar a entrega.
- **"Faltou item"** troca a lista por caixas de marcar. **"Avisar a loja"** abre uma ocorrência para a loja (veja abaixo). O motoboy entrega o resto e segue: ele nunca espera a decisão. Sem internet, ou com o servidor antigo, o aviso vai pela conversa com a loja, que reenvia sozinha: "Faltou item no pedido #1048 (Helena Prado): 1x Guaraná Antarctica 2L."
- **"Ver itens do pedido · N itens"**, na tela da entrega, abre a lista de novo a qualquer momento.

**Implantação:** primeiro as migrations 20261224120000 e 20261224120100, nessa ordem (o painel e as Edge Functions antigas continuam funcionando, porque `p_items` tem valor padrão). Depois o painel, o deploy de `ifood-sync` e `ifood-webhook` e o app 1.0.13. Para os itens do cupom, a loja precisa da versão nova do programa da impressora.

### "Faltou item" vira ocorrência (migration 20261224120100)

**Banco:**
- A tabela `missing_item_reports` só é lida e gravada pelas funções abaixo, com RLS ligada e sem acesso direto.
- Ela guarda uma ocorrência por entrega: o que faltou, quem avisou, quando, e como a loja resolveu.

**Comandos:**

| Comando | Regras |
| --- | --- |
| `report_missing_items(request_id, route, delivery, items)` | Só o motoboy da rota, com a rota na rua ou voltando. Vale para a entrega em que ele está na porta (NEXT) ou para uma que ele já entregou nessa rota (aviso que chegou depois do deslize). Os itens passam pelo mesmo limpador de `orders.items`. O mesmo `request_id` responde a mesma ocorrência. Um aviso novo com a ocorrência aberta troca a lista. Com a ocorrência já resolvida: `RPM_ISSUE_CLOSED`. |
| `resolve_missing_items(restaurant, report, resolution, refund_cents)` | Só membros da loja. `SEND`: cria um pedido para o mesmo cliente e endereço (com o pino), só com o que faltou, `PAID` (não cobrar), referência "#1048 faltou" e a observação "Faltou do pedido #1048: …". Ele entra em Aguardando despacho para qualquer motoboy, e repetir não cria outro. `REFUND`: grava o valor (R$ 0,01 a R$ 100.000), e o reembolso é feito fora do app (Pix ou o app do pedido). `DONE`: só fecha. Outra decisão depois da primeira: `RPM_ISSUE_CLOSED`. |

**Painel:** o quadro (`get_operations_board`) traz `missingItems`, com as ocorrências abertas e as das últimas 24 horas.
- Uma ocorrência nova toca o som de alerta e, enquanto não for resolvida, um lembrete suave a cada 8 s. No painel real o som já vem ligado; "Silenciar som" vale para aquele computador até a loja ativar de novo. O navegador só libera som depois do primeiro clique na página: até lá o botão mostra "Ativar som", e qualquer clique ou tecla liga.
- Aparece o aviso "Faltou item no pedido #1048", com o botão "Resolver na Central".
- O contador de pendências soma essas ocorrências.
- Na Central de ocorrências, cada uma tem "Enviar o que faltou", "Reembolsar o cliente" (pede o valor), "Já resolvido" e "Conversar com o motoboy".
- Se o valor cobrado na porta precisa mudar, a loja conversa com o motoboy ou com o cliente pelo chat. A ocorrência não muda a cobrança, e o fechamento do dia não muda.

**Erros:** `RPM_COURIER_REQUIRED`, `RPM_ROUTE_NOT_FOUND`, `RPM_DELIVERY_STATE`, `RPM_REQUEST_ID_REQUIRED`, `RPM_MISSING_ITEMS_FIELDS`, `RPM_MEMBER_REQUIRED`, `RPM_ISSUE_NOT_FOUND`, `RPM_ISSUE_CLOSED`.

## Loja vê "Sem GPS" quando a localização do motoboy desliga na rota (migration 20261227120000)

Desde o app 1.0.15 o motoboy é avisado quando a localização do celular desliga na rua. Agora a loja também vê.
Contar "sem ponto há X min" daria alarme falso: o app só manda ponto depois de andar 10 m, então um motoboy
parado na porta do cliente fica minutos sem mandar nada. Por isso o próprio app diz quando desligou e quando voltou.

**Banco:** `routes.location_off_since` e `routes.location_off_reason` (`SWITCHED_OFF` ou `NO_PERMISSION`), as duas nulas
quando a localização funciona. Migration só aditiva.

| Comando | Regras |
| --- | --- |
| `report_courier_location_state(route, problem)` | Só o motoboy da rota. `problem` nulo = funcionando; `SWITCHED_OFF` = chave de localização do celular desligada; `NO_PERMISSION` = app sem permissão. Outro valor: `RPM_LOCATION_FIELDS`. A hora é a do servidor e fica a primeira enquanto continuar desligada. Com a rota fora da rua não muda nada e não dá erro. Só grava (e acorda o painel) quando muda. |

**App (1.0.16):** o serviço do turno manda o estado a cada mudança da chave ou da permissão, e uma vez no começo de
cada rota (limpa um "desligado" deixado por um app que foi fechado). Sem internet, tenta de novo na próxima leitura (15 s).

**Painel:** o quadro traz `locationOff` (rotas na rua com a localização desligada). Depois de 1 minuto desligada
(um liga e desliga sem querer não aparece), a fila de motoboys mostra "! Sem GPS · 5 min" na linha do motoboy e o
cartão da rota em "Acompanhar rotas" diz "! Sem GPS · 5 min · localização do celular desligada. Loja e cliente não
veem o motoboy no mapa."

**Implantação:** primeiro a migration (o app 1.0.15 e o painel antigo continuam funcionando), depois o painel e o app 1.0.16.

## "Entregue" sem internet (app 1.0.16, sem migration)

Garagem, subsolo ou rua sem sinal: antes o deslize "Entregue" dava "Sem conexão" e o motoboy tinha que deslizar de novo depois.

- Sem resposta da internet, a entrega fica guardada no celular (preferências do app, fora do backup) com o mesmo `request_id` do deslize e a posição daquele momento. O app diz "Sem internet: a entrega ficou guardada no celular e vai sozinha quando o sinal voltar. Pode seguir.", mostra a parada como entregue e o próximo cliente na frente. Com tudo entregue, mostra a volta para a loja (a não ser que uma ocorrência ainda espere a loja). Uma faixa fica na tela: "1 entrega guardada no celular...".
- Ela vai sozinha, na ordem do deslize, em cada leitura do app na tela e em cada leitura do serviço do turno (15 s na rota), então vai também com o celular no bolso. O mesmo `request_id` faz o servidor nunca registrar duas vezes, mesmo quando a primeira tentativa chegou e só a resposta se perdeu.
- Longe do endereço (mais de 300 m, a mesma regra do servidor, medida no celular com o pino da parada), o motoboy confirma na hora, como com internet.
- Recusada pelo servidor quando vai (a loja cancelou o pedido nesse meio tempo, a rota acabou): sai da fila e o app diz "A entrega de Helena Prado não foi registrada: ...". Outros erros (servidor fora, sessão vencida) mantêm a entrega para a próxima tentativa.
- Não vale para parada com código de entrega (do iFood ou da loja), que precisa ser conferido na hora.
- Limite: o horário registrado é o de quando a entrega chega ao servidor, não o do deslize.

## Código na entrega fora do iFood (migration 20261228120000, app 1.0.17)

A loja para de entregar a notinha ao motoboy, então ele não tem o telefone do cliente (o `get_courier_route` nunca trouxe).
Com a opção ligada em Dados da loja ("Código na entrega"), a parada pede um código na porta quando o pedido **não é do
iFood** e tem o **celular do cliente** (`customer_phone`; contato de app ou número de marketplace fica em
`customer_contact` e não conta). O código são os **4 últimos números desse celular**. Desligada por padrão.

| Comando | Regras |
| --- | --- |
| `set_delivery_code_required(restaurant, on)` | Dono ou gerente (`RPM_MANAGER_REQUIRED`). Vale na hora, também para as paradas já na rua. `get_route_settings` devolve `deliveryCodeRequired`. |
| `complete_delivery_with_code(request, route, delivery, code, lat?, lng?, acc?)` | Só o motoboy da rota, só a parada atual (`RPM_DELIVERY_STATE`). Código de 4 números (`RPM_DELIVERY_CODE_FIELDS`). Errado: responde `{ outcome: 'WRONG_CODE', attemptsLeft }` sem erro, para a contagem ficar gravada. Depois de 10 errados: `RPM_DELIVERY_CODE_LOCKED`. Certo: roda o `complete_delivery` como o motoboy, aceitando longe do pino (o código prova a porta; a loja ainda vê a distância). Mesmo `request` depois de entregue: devolve a entrega já feita. Opção desligada ou pedido sem celular: `RPM_DELIVERY_CODE_NOT_REQUIRED`. Os números digitados nunca são gravados. |
| `complete_delivery` | Numa parada que pede o código da loja e ainda não teve o certo: `RPM_DELIVERY_CODE_REQUIRED`. |
| `store_complete_delivery` | Continua funcionando: a loja pode marcar "Entregue" no painel (celular descarregado, cliente sem o código). |

**App:** a parada traz `codeRequired` e `codeKind` (`IFOOD` ou `STORE`). O mesmo cartão do código do iFood aparece no
lugar do "Entregue", com "Peça ao cliente os 4 últimos números do telefone dele.", e manda para
`complete_delivery_with_code`. Sem internet o código não fica guardado no celular: os números ficam no cartão para tentar de novo.

**Cliente:** enquanto o pedido está vindo, a página de acompanhamento mostra os 4 números ("Código de entrega", com "Diga ao
entregador só quando ele chegar."). Vêm em `deliveryCodeDigits` (migration `20270104120000`, pedido do Henrique em 27/12/2026;
antes a página só dizia que eram os 4 últimos do telefone). Quem tem o link vê o código: o link só vai para o celular do
cliente ou é passado pela loja. O motoboy não tem como lê-lo: a mesma migration tira dele a leitura direta da tabela
`deliveries` (o app só usa os comandos).

**Implantação:** primeiro a migration (com a opção desligada nada muda), depois o painel e o app 1.0.17. Só ligar a opção
numa loja quando os motoboys dela estiverem no 1.0.17: no app antigo, a parada com código abre o cartão do iFood, que
recusa, e só a loja consegue marcar "Entregue".
