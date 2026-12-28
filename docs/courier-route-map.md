# Mapa da rota no app do motoboy

Pedidos do dono em 2026-12-28: ver no app onde fica cada entrega, sem pesar o app nem gastar bateria; depois, um mapa de verdade no mapa grande, porque a foto borrava no zoom. Por isso são dois mapas:

- **a faixa** na tela da rota é uma **imagem parada**;
- **o mapa grande** é um **mapa de verdade** (Mapbox Maps SDK). Ele só existe enquanto está aberto, não segue o motoboy e não lê o GPS.

## O que o motoboy vê

- **Na tela da rota:** a faixa com as ruas, a loja e as entregas numeradas. A da vez é laranja, a entregue vira ✓ e a que não deu certo vira "!".
- **Mapa grande:** um toque na faixa (ou numa entrega da lista, antes de sair) abre o mapa na tela toda, com um cartão por entrega. Arrastar e dar zoom mostram todas as ruas nítidas. Tocar num número traz o cartão dele, e a ponta do número marca o lugar exato do cadastro. O botão da lupa vai até a entrega e volta para a rota toda. "Navegar" continua abrindo o app de mapas do celular.
- **Celular pequeno ou letra muito grande:** na rua, a faixa vira o botão "Ver as entregas no mapa", no lugar do título, para o deslizar não sair da tela (menos de 770 dp de altura útil).
- **Sem a imagem da faixa** (sem internet, função não publicada, pedido sem ponto no mapa): a tela da rota fica como era antes. O app tenta de novo depois de 1 e de 2 minutos e para.
- **Sem as ruas do mapa grande:** um aviso no lugar delas, e os cartões continuam. O app tenta de novo sozinho enquanto o mapa estiver aberto.

## A faixa

1. O app pede à Edge Function `route-map`: rota, tamanho em dp e tema (`{ routeId, width, height, dark, ownCredits }`).
2. A função lê a rota **com o login do motoboy** (`get_courier_route`). Rota de outro motoboy responde 404, e o Mapbox nem é consultado.
3. Ela calcula o recorte em que a loja e todas as entregas cabem e pede a imagem à Static Images API. Os apps 1.0.20 e 1.0.21 também pedem por aqui o mapa grande e, com `deliveryId`, o quarteirão de uma entrega (zoom 16,5).
4. A resposta é a imagem e o cabeçalho `x-map-frame: longitude,latitude,zoom`. O app desenha os números por cima com a mesma projeção (`work/RouteMaps.kt`), então entregar ou trocar a ordem não pede imagem nova.

A imagem fica na pasta temporária do app, só no celular, e é apagada quando a rota termina ou o motoboy sai da conta. O servidor não guarda nada.

## O mapa grande

1. Ao abrir, o app pede à mesma função `{ routeId, live: true }`. Só o motoboy daquela rota recebe `{ token, dark, light }`: um token público do Mapbox e os dois estilos. O token fica só na memória do app: o APK é público no GitHub, então nada de token dentro dele.
2. O celular desenha as ruas (`ui/components/MapboxStreets.kt`). O norte fica sempre para cima e o mapa não inclina.
3. Os números são do app, desenhados por cima (`LivePins`), com a mesma projeção da faixa. Fechar a tela apaga o mapa.

Os testes trocam o Mapbox por um mapa de mentira (`LocalLiveStreets`): o de verdade só desenha num celular, então mudanças nele precisam ser conferidas num aparelho antes de publicar.

## Privacidade

Ao Mapbox vão só a região que está na tela e, no mapa grande, o que todo mapa dele recebe (endereço de internet e modelo do celular). Nome, endereço e pontos das entregas não saem. A coleta de uso e de localização do Mapbox é desligada pelo app.

**Créditos:** o logo e os créditos do Mapbox ficam sempre à vista. Na faixa, o app os desenha sobre a imagem (`ownCredits`); no mapa grande, o próprio Mapbox.

## Cores

- **Claro:** o estilo pronto `mapbox/streets-v12`.
- **Escuro:** um estilo nosso, "azul noite", escolhido pelo dono em 2026-12-28 porque o escuro pronto do Mapbox (`dark-v11`) quase não mostra ruas e nomes. O arquivo é `supabase/map-styles/rpm-motoboy-escuro.json`, e o Mapbox desenha a cópia que está na conta da RPM.

Para mudar as cores: editar o arquivo, enviá-lo no [Mapbox Studio](https://console.mapbox.com/studio) (Novo estilo → Carregar), trocar o endereço em `STYLES` (`supabase/functions/_shared/route-map.ts`) e publicar a função. O app não muda. Não apague do Mapbox o estilo em uso: o escuro ficaria sem mapa.

## Custo

Consultado em 2026-12-28:

- **Faixa:** a Static Images API dá 50 mil imagens grátis por mês; depois, US$ 1 por mil. É 1 imagem por rota, e outra se o celular trocar de tema ou a loja incluir uma entrega fora do recorte.
- **Mapa grande:** cobrado por celular que abriu o mapa no mês, não por abertura. São 25 mil celulares grátis por mês; depois, US$ 4 por mil.

## Publicar

1. No Mapbox, criar um token público só para o app, com os escopos públicos padrão, e guardá-lo no segredo `MAPBOX_APP_TOKEN` do Supabase. Ele é separado do `MAPBOX_ACCESS_TOKEN` (do servidor, com o escopo `styles:tiles`) para um poder ser trocado sem o outro. Sem ele, a faixa funciona e o mapa grande mostra o aviso.
2. `npx supabase functions deploy route-map --workdir .` (com verificação de JWT, o padrão). Mexe no projeto hospedado: só com autorização. Continua servindo os apps antigos.
3. Testar o mapa grande num celular e só então publicar o app.

Não há migration.
