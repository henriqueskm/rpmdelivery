# Simulação do painel no site

`rpmdelivery.com.br/simulacao` é uma cópia clicável do layout "Mapa inteiro" para quem ainda não é cliente. O site leva até ela pelo botão "Testar o painel" e pela seção "Teste o painel agora". Ela abre sempre ocupando a janela toda, no computador e no celular.

- É uma página estática em `public/site/simulacao/`, servida em `/simulacao` por um rewrite do `next.config.ts`. Não usa Supabase, login nem Mapbox: nada do que o visitante faz é salvo, e nenhuma visita consome a cota do Mapbox.
- O mapa é o MapLibre GL 5.24.1 (`vendor/`, licença junto) desenhando as ruas de Itatiba de `js/cidade.js` (Overture Maps / OpenStreetMap, ODbL; o crédito no rodapé do mapa é obrigatório).
- Loja, clientes, pedidos e motoboys são inventados (`js/estado.js`). Os motoboys andam cerca de 3 vezes mais rápido que na rua (`js/simulacao.js`).
- A visita guiada de quatro passos fica em `js/guia.js`; no fim ela leva ao WhatsApp da RPM. O número também está em `features/site/content.ts`: se mudar, mude nos dois.
- É uma cópia, não o painel: quando o painel mudar de aparência, a simulação só muda se alguém a atualizar. Os limites de prazo repetem `features/operations/deadlines.ts`.
- Teste: `tests/e2e/site-simulation.spec.ts`. A imagem da seção é `public/site/simulacao.webp` (1280x720 em 2x, depois de "Sugerir rota"); ao trocar, rode `node tools/site-images.mjs`.
