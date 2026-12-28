# Velocidade: o que foi feito e como medir

Avaliação de 2026-12-27, a partir de uma lista de dicas do Henrique. Já existiam: CDN, Brotli, cache dos arquivos do sistema, espera de 300 ms na busca de endereço, limite de tempo nas APIs de fora, fontes próprias e o mapa carregado à parte.

## Quadro do painel (`get_operations_board`)

O painel lê o quadro a cada 5 s. A numeração (`R-12`, `345`) percorria todos os pedidos e rotas da loja, e as conversas vinham todas as que "Fechar o dia" ainda não tinha apagado. Migration `20270103120000_board_light_read.sql`:

- primeiro acha o que está na tela (em andamento, mexido nas últimas 12 h ou numa rota mostrada) e só depois lê essas linhas;
- o número é "quantos vieram antes do mais antigo da tela" (contagem pelo índice) mais a ordem dali em diante. **Os números não mudam.** Se todos os pedidos da tela têm número da loja, nem conta;
- conversas: turno ou entrega em aberto, mais as com mensagem nas últimas 12 h. Nada é apagado, e a resposta tem o mesmo formato, então a migration e o site podem subir em qualquer ordem.

Medido no PGlite local (não é o banco real): 40 pedidos na tela, 12,5 mil rotas e 50 mil pedidos de histórico, 1.515 conversas antigas não apagadas.

| | Antes | Depois |
| --- | --- | --- |
| Tempo no banco (mediana de 9) | 174 ms | 29 ms |
| Resposta | 365 KB (51 KB comprimida) | 26 KB (5 KB) |

Um pedido muito antigo que ficou em aberto e sem número da loja faz a contagem começar nele: 47 ms no mesmo teste. O contrato está em `tests/sql/delivery-core/board-light-contracts.sql`.

## Região do servidor

O banco fica em São Paulo e as funções da Vercel rodavam em Washington (`iad1`, o padrão). `vercel.json` põe em `gru1`. Vale para `/api/geocoding/*` e `/api/routing/*`, que consultam o banco antes do Mapbox. Conferir depois de publicar: `x-vercel-id` de uma rota `/api/...` traz a região da função no segundo trecho (`...::gru1::...`).

## Imagens do site

`SiteImage` (`features/site/site-image.tsx`) oferece vários tamanhos e o navegador escolhe. Os tamanhos ficam em `features/site/site-images.json`; ao trocar uma imagem de `public/site`, rode `node tools/site-images.mjs`.

## Abertura das telas

- `useWorkspace` pede a conta e o acesso à loja ao mesmo tempo, e uma vez só (antes, abrir a página conferia tudo duas vezes, porque o Supabase também avisa `SIGNED_IN` ao abrir).
- A conta conferida fica na memória da aba: a página seguinte abre na hora e confere de novo por trás. Recarregar começa do zero e sair apaga. Quem decide o que cada conta lê continua sendo o banco.
- Esqueleto da tela no lugar do texto "Carregando" (`PanelSkeleton`, `WorkspaceStatus`).
- O layout do painel (colunas ou mapa inteiro) fica guardado no computador da loja, e o servidor não o conhece. A página chega com os dois esqueletos, e um script curto (`InlineScript`) escolhe o certo antes do primeiro desenho. Se mudar o tamanho de algo no topo do mapa inteiro, ajuste `panel-skeleton.css` junto.
