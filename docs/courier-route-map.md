# Mapa parado da rota no app do motoboy

Pedido do dono em 2026-12-28: ver no app onde fica cada entrega, sem pesar o app nem gastar bateria. Por isso o mapa é uma **imagem parada**: não segue o motoboy, não lê o GPS e não traz SDK de mapa para o app.

## O que o motoboy vê

- **Na tela da rota:** uma faixa com as ruas, a loja e as entregas numeradas. A da vez é laranja, a entregue vira ✓ e a que não deu certo vira "!".
- **Mapa grande:** um toque na faixa (ou numa entrega da lista, antes de sair) abre a imagem na tela toda, com um cartão por entrega. Tocar num número traz o cartão dele. "Navegar" continua abrindo o app de mapas do celular.
- **Zoom:** com dois dedos, dois toques ou o botão da lupa. O número não cresce junto, e a ponta dele marca o lugar exato do cadastro. Quando os dedos param, chega uma imagem nítida do que está na tela, em qualquer parte da rota.
- **Celular pequeno ou letra muito grande:** na rua, a faixa vira o botão "Ver as entregas no mapa", no lugar do título, para o deslizar não sair da tela (menos de 770 dp de altura útil).
- **Sem imagem** (sem internet, função não publicada, pedido sem ponto no mapa): a tela da rota fica como era antes. O app tenta de novo depois de 1 e de 2 minutos e para.

## Como funciona

1. O app pede à Edge Function `route-map`: rota, tamanho em dp e tema (`{ routeId, near?, width, height, dark, ownCredits }`).
2. A função lê a rota **com o login do motoboy** (`get_courier_route`). Rota de outro motoboy responde 404, e o Mapbox nem é consultado.
3. Ela calcula o recorte em que a loja e todas as entregas cabem e pede a imagem à Static Images API. Com `near` (`{ longitude, latitude, zoom }`), o recorte é o lugar que o motoboy está olhando de perto; ele precisa estar na rota ou em volta dela, para a função não virar um serviço de mapas aberto. Os apps 1.0.20 e 1.0.21 mandam `deliveryId` no lugar: o quarteirão daquela entrega (zoom 16,5).
4. A resposta é a imagem e o cabeçalho `x-map-frame: longitude,latitude,zoom`. O app desenha os números por cima com a mesma projeção (`work/RouteMaps.kt`), então entregar ou trocar a ordem não pede imagem nova.

**Privacidade:** ao Mapbox vão só o centro, o zoom e o tamanho da imagem. Nome, endereço e pontos não saem no pedido. O token fica no servidor.

**Guarda:** a imagem da rota inteira fica na pasta temporária do app, só no celular, e é apagada quando a rota termina ou o motoboy sai da conta. As imagens de perto ficam só na memória do app. O servidor não guarda nada.

**Créditos:** o logo e os créditos do Mapbox ficam sempre à vista: desenhados pelo app sobre a imagem (`ownCredits`). O app 1.0.20 só os desenha no mapa grande; para ele, a faixa continua vindo com os créditos dentro da imagem.

## Cores

- **Claro:** o estilo pronto `mapbox/streets-v12`.
- **Escuro:** um estilo nosso, "azul noite", escolhido pelo dono em 2026-12-28 porque o escuro pronto do Mapbox (`dark-v11`) quase não mostra ruas e nomes. O arquivo é `supabase/map-styles/rpm-motoboy-escuro.json`, e o Mapbox desenha a cópia que está na conta da RPM.

Para mudar as cores: editar o arquivo, enviá-lo no [Mapbox Studio](https://console.mapbox.com/studio) (Novo estilo → Carregar), trocar o endereço em `STYLES` (`supabase/functions/_shared/route-map.ts`) e publicar a função. O app não muda. Não apague do Mapbox o estilo em uso: o escuro ficaria sem mapa.

## Custo

A Static Images API dá 50 mil imagens grátis por mês; depois, US$ 1 por mil (consultado em 2026-12-28). Cada rota usa:

- 1 imagem da faixa;
- 1 do mapa grande, só se ele for aberto;
- 1 cada vez que o motoboy para de mexer num lugar, ou num zoom, que nenhuma imagem em mãos mostra nítido. Cada uma cobre 40% a mais que a tela e vale para meio nível de zoom, então arrastar pouco não pede outra. O limite é de 40 por rota; depois disso, o mapa volta a borrar no zoom.

Trocar o tema do celular ou a loja incluir uma entrega fora do recorte pede outra. Estimativa para 5.000 entregas por mês em rotas de 3, com 2 olhadas de perto por entrega: umas 13.300 imagens, dentro do grátis.

## Publicar

1. O segredo `MAPBOX_ACCESS_TOKEN` já existe no Supabase; o token precisa do escopo `styles:tiles`.
2. `npx supabase functions deploy route-map --workdir .` (com verificação de JWT, o padrão). Mexe no projeto hospedado: só com autorização.
3. Publicar o app, depois da função: a função antiga não conhece `near` e devolveria a rota inteira no lugar do zoom. A função nova continua servindo os apps antigos.

Não há migration.
