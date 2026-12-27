# Menu da loja e páginas por cima do painel

As páginas da loja ficam em `app/(loja)/` e dividem o mesmo layout, `features/shell/store-shell.tsx`.
Os endereços não mudaram (`/dashboard`, `/relatorios`, `/integracoes`, `/loja`, `/motoboys`, `/administracao`).

- **O painel não sai da tela.** Depois de aberto, `/dashboard` fica montado e as outras páginas abrem por cima
  dele. O mapa não carrega de novo (o Mapbox cobra por mapa), e a aba, os filtros e a rota em montagem continuam.
- **O painel segue trabalhando** com uma página aberta: avisos sonoros, impressora e despacho automático.
- **Página aberta direto pelo endereço** (ou com F5) aparece sozinha, sem carregar o painel nem o mapa.
- **A volta relê o que é lido uma vez só**: nome da loja, iFood, integrações, WhatsApp e despacho automático
  (`returns`, em `features/shell/shell-context.ts`). Um hook novo do painel que leia algo configurado em outra
  página precisa depender de `returns`.
- **Saída com texto digitado** pergunta antes ("Sair sem salvar?"): Esc, clique fora, menu e Voltar à operação.

O menu (`features/operations/store-menu.tsx`) tem um ícone e um nome por linha. Explicação não aparece solta:
fica no "?" da linha (`menu-computer.tsx`), e só o estado curto, como "Programa fechado", fica à vista.

A partir de 1100 px a página abre ao lado do menu; abaixo disso ocupa a janela. A Administração ocupa sempre a
janela toda. Testes: `tests/e2e/store-shell.spec.ts`.
