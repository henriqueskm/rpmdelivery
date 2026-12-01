# Avisos ao vivo (Supabase Realtime)

O painel e o app do motoboy liam o banco em intervalos: o painel a cada 5 s com a aba visível, o app a cada 30 s na fila (10 s perto da retirada, 15 s com a tela aberta). Agora o banco **avisa** quando algo muda, e a leitura acontece na hora.

```
pedido, entrega, rota ou turno muda ──▶ gatilho live_signal (migration 20261215120000)
   realtime.send('{}', 'changed', <tópico>, private) — uma vez por tópico por transação, depois do commit
   store:<id da loja>        → painel: relê o quadro (get_operations_board), mesmo com a aba em segundo plano
   courier:<id do usuário>   → app: o serviço do turno relê a tela (get_courier_home) e toca o aviso
```

- **Nada vai na mensagem:** só "changed". Quem recebe lê o que já lia, com as mesmas permissões.
- **Quem ouve o quê:** canal privado, com RLS em `realtime.messages` (`private.can_hear_topic`):
  - `store:<id>`: membros ativos da loja ativa;
  - `courier:<id>`: só o próprio usuário.
  - Ninguém consegue enviar nesses tópicos; só o banco.
- **Quem recebe o aviso de cada mudança:**
  - pedido, entrega ou rota: a loja e o motoboy da rota;
  - turno: a loja, o motoboy do turno (mesmo recusado) e todos os motoboys com turno aberto na loja, porque a fila andou.
- **Não trava nada:** se o Realtime falhar, a mudança é salva do mesmo jeito. As leituras em intervalo continuam como reserva.
- **App:** uma conexão (OkHttp, protocolo Phoenix 1.0.0) enquanto o turno está aberto, no serviço do turno. Reconecta sozinha (2 s a 60 s). Ao entrar no canal, relê uma vez, para pegar o que mudou enquanto estava fora. Com a tela desligada por muito tempo o Android pode cortar a conexão; aí vale o intervalo antigo até ela voltar.
- **Custo:** dentro do plano grátis (200 conexões simultâneas, 2 milhões de mensagens por mês). Cada painel aberto e cada motoboy em turno é uma conexão.
- **Banco local e CI:** sem Realtime, os gatilhos não enviam nada e a política não é criada. O teste `live-signals-contracts.sql` usa um `realtime.send` de mentira para conferir os tópicos.

## Ainda não verificado

- No projeto hospedado, depois da migration: o painel e o app entrarem no canal privado (a política de RLS) e o aviso chegar. Conferir no celular com a tela apagada quanto a conexão aguenta.
