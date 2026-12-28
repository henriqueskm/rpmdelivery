# Fechar o dia

No fim do expediente, a loja encerra o turno de todos os motoboys de uma vez e guarda o relatório do dia.

Fecha à mão ou sozinho, no horário que a loja escolher em **Dados da loja**.

Migrations: `20261205120000_store_day_close.sql` e `20270106120000_auto_day_close.sql` (fechamento automático, resumo com as entregas e correção de pagamento).

## Onde fica

- **Menu "⋯" no topo da coluna Motoboys** (ao lado de "1 disponível"), com as três opções: Convites e vínculos, Pagamentos e Fechar o dia. Assim a fila começa logo abaixo do título.
- **Também no menu da loja** (☰), abaixo de "Pagamentos dos motoboys".

## O que a tela mostra

1. **Turnos abertos:** cada motoboy, com "Na fila", "Aguardando aprovação" ou "Em rota: o turno continua até voltar".
2. **O período:** desde o último fechamento. No primeiro fechamento da loja, as últimas 24 horas.
3. **O resumo até agora:** os pedidos recebidos no período e as mesmas partes do resumo do dia, abaixo.
4. **"Encerrar turnos e fechar o dia":** pede confirmação antes. Por exemplo: "Encerra 2 turnos e salva o relatório. 1 motoboy em rota continua até voltar."
5. **Depois de fechar:** abre o resumo do dia.
6. **"Rever um dia fechado":** os últimos 60 fechamentos, com a hora e quem fechou. A mesma lista fica em **Relatórios**, em "Dias fechados".

## Resumo do dia

A mesma janela no painel, depois de fechar, e em Relatórios (`features/day-close/`).

- **Três números:** entregas, cobrado na porta e a pagar aos motoboys.
- **O que ficou pendente:** pedidos sem rota, motoboys ainda na rua e entregas sem forma de pagamento.
- **Pagamentos:** dinheiro, cartão e Pix. "Já pago" mostra só quantos pedidos, porque o sistema não guarda o valor deles.
- **A pagar aos motoboys:** encosta mais o valor por entrega. O dinheiro cobrado na porta **não entra nessa conta**, porque o motoboy o entrega à loja na volta de cada rota. Tocar no motoboy mostra as entregas dele.
- **Corrigir um pagamento:** qualquer membro ativo da loja. Muda o pedido, a entrega no resumo e os totais. O resumo mostra o valor anterior e quem corrigiu. Voltar ao valor de antes apaga a marca de correção.
- **Ocorrências:** a última tentativa sem sucesso de cada entrega e cada "Faltou item", com o desfecho até a hora do fechamento.
- **Imprimir:** só o resumo, com os motoboys que estiverem abertos na tela.
- **Dia do título:** a noite pertence ao dia em que começou. Um fechamento até as 6h leva o nome do dia anterior.
- **Relatórios salvos antes** da migration `20270106120000` não têm a lista de entregas: abrem sem as entregas, as ocorrências e a correção.

## Fechar o dia sozinho

Em **Dados da loja**, grupo "Fim do dia". Desligado por padrão. Só o dono ou o gerente muda. O horário é o de São Paulo.

- **Quem fecha é o banco**, não o painel: um agendamento do `pg_cron` roda `private.close_due_days()` a cada minuto. Funciona com o computador da loja desligado.
- **10 minutos antes,** o painel avisa e diz quais turnos terminam. **"Adiar 30 min"** vale só para aquele dia e pode ser repetido, até 12 horas depois do horário marcado. Dois balcões apertando juntos adiam uma vez só. "Voltar para 23:40" desfaz enquanto o horário não passou.
- **Pedido sem rota no horário:** o dia não fecha, e o painel pergunta ("Ver pedido", "Fechar assim mesmo", "Adiar 30 min"). Fechar pelo aviso sempre pede confirmação.
- **Motoboy na rua no horário:** espera a volta à loja e fecha. "Fechar agora" segue a regra do fechamento à mão.
- **Três horas sem solução:** fecha assim mesmo, e o resumo mostra o que ficou pendente.
- **Dia sem movimento** (nenhum turno, pedido ou entrega desde o último fechamento): não fecha nem avisa.
- **Fechar à mão** quando faltam 10 minutos ou menos, ou enquanto espera, conta como o fechamento do dia: o automático passa para o dia seguinte.
- **O resumo abre sozinho no painel** até alguém da loja fechar a janela, em qualquer computador. Espera se houver outra janela aberta. Depois de 7 dias não abre mais, mas continua em Relatórios.
- **Loja suspensa** não fecha.

## Regras

- **Período, não dia do calendário:** o relatório vai do último fechamento até agora. Uma loja que fecha à 1h da manhã não perde as entregas depois da meia-noite.
- **Quem está em rota não bloqueia o fechamento:** o turno dele continua até voltar. As entregas que ele fizer depois entram no próximo fechamento.
- **Os demais turnos terminam:** na fila ou aguardando aprovação, terminam como `ENDED`, com `ended_by` de quem fechou. O app do motoboy volta para a tela inicial na próxima leitura.
- **Pedidos aguardando despacho** não são cancelados: aparecem no relatório e continuam no painel.
- **Quem pode fechar:** qualquer membro ativo da loja, operador incluído, a mesma regra de encerrar um turno.
- **Valores dos motoboys:** os mesmos de "Pagamentos". A encosta conta uma vez por motoboy por dia do calendário, com o primeiro turno do dia, com os valores copiados na aprovação do turno e na entrega. Dois fechamentos no mesmo dia (almoço e jantar) não a contam duas vezes; antes da migration `20270106120000` contavam.
- **O relatório salvo não muda depois**, mesmo que valores e pedidos mudem. A exceção é a correção de um pagamento, feita no próprio resumo.

## Banco

- **Tabela `private.store_day_closes`:** guarda loja, início do período, hora do fechamento, quem fechou, id da requisição e o relatório em `jsonb`. Fica fora da API.
- **`get_day_close(loja)`:** turnos abertos, prévia do relatório e lista de fechamentos.
- **`close_store_day(loja, id da requisição)`:** encerra os turnos, salva e devolve o relatório.
  - O mesmo id de novo responde o fechamento já salvo.
  - Dois fechamentos ao mesmo tempo são feitos um depois do outro, porque a loja fica travada com `for no key update`. Pedidos e rotas continuam sendo salvos enquanto isso.
- **`get_day_close_report(loja, fechamento)`:** um relatório salvo. O nome do cliente não é copiado para o relatório: é lido do pedido.
- **`get_closed_days(loja)`:** a lista de "Dias fechados".
- **`correct_day_payment(loja, fechamento, entrega, forma, valor)`:** a correção, com o fechamento travado; os totais são refeitos das entregas do relatório.
- **Tabela `private.store_day_schedules`:** ligado ou não, o horário, o próximo fechamento marcado e quando ele vence. `set_day_close_schedule`, `postpone_day_close` e `restore_day_close` mudam; `get_route_settings` (`dayClose`) e `get_operations_board` (`dayClose`, `daySummary`) mostram.
- **`private.close_due_days()`:** trava a loja com `skip locked` e depois o horário, na mesma ordem do fechamento à mão. Se um balcão estiver fechando naquele instante, tenta de novo no minuto seguinte. O erro de uma loja vira aviso no log e não impede as outras. A corrida 12 cobre isso.
- **Concorrência:** os turnos são travados primeiro e conferidos num comando seguinte, que já enxerga uma rota criada nesse meio-tempo. O motoboy que acabou de receber uma rota fica com o turno. A corrida 11 de `tests/sql/run-delivery-core.sh` cobre isso no PostgreSQL 17.
- **Leituras sem trava:** `get_day_close` e `get_day_close_report` são `stable`, e a API as roda numa transação somente leitura. Por isso conferem o membro com `private.require_member_to_read`, sem `for share` (migration `20261207120000`). A primeira versão travava a linha do membro e falhava com 25006 no painel, com a mensagem "Não foi possível concluir agora".
- **Testes:** `auto-day-close-contracts.sql` e `day-close-contracts.sql`, em `tests/sql/delivery-core/`, inclusive dentro de uma transação somente leitura, como a API faz.

## Aviso ao motoboy

Migration `20261206120000_shift_ended_by_store.sql`.

- **No app:** quando a loja encerra o turno, o app mostra "Cozinha da Vila encerrou seu turno às 23:40." na tela inicial.
- **Com o celular no bolso:** o serviço do turno dispara a notificação **"Turno encerrado pela loja"** antes de parar.
- **De onde vem:** `get_courier_home` traz `shiftEndedByStore` (turno, loja e hora). Vale só para o último turno do motoboy, nas últimas 12 horas, e some quando ele pede um turno novo.
- **Turno encerrado pelo próprio motoboy** não gera aviso.
- **Testes:** `tests/sql/delivery-core/shift-ended-contracts.sql`.

## Publicação e conferência

A migration instala o `pg_cron` quando o banco o oferece e cria dois agendamentos: `close-store-days` (a cada minuto) e `close-store-days-history` (apaga do histórico as execuções com mais de 7 dias). Onde não há `pg_cron`, como nos bancos de teste, ela só avisa. Aplique a migration **antes** de publicar o painel.

Para conferir depois de publicar: `select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;`. Para parar tudo sem mexer nas lojas: `select cron.unschedule('close-store-days');`.

## Fora desta etapa

- Marcar o acerto como pago.
- Exportar o relatório em planilha.
