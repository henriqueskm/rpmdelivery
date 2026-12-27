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

## Visual das páginas

Relatórios, Integrações, Dados da loja e Motoboys e convites seguem o menu: grupos brancos, uma linha por item e pouco
texto à vista. As peças ficam em `components/`:

- `help.tsx`: o "?" ao lado de um nome e a explicação que ele abre (`HelpTitle` para títulos, `useHelp` para linhas).
- `settings-list.tsx` e `.css`: a linha com nome e controle, o número com a unidade e o texto. A classe `store-screen` na
  página liga o conjunto.
- `switch.tsx`: liga e desliga **na hora**, sem botão Salvar. O `SavedSwitch` muda ao toque e volta se o servidor recusar.
- `ask-first.tsx`: a pergunta antes do que não tem volta (desligar, revogar, trocar credenciais). O foco começa em Cancelar.

Regras: o nome aparece sempre; a descrição fica no "?"; fica à vista só o que a loja precisa saber **antes** de usar (o
risco do WhatsApp, a versão do app para o código na entrega); o botão Salvar só aparece quando há algo a salvar. O
resultado de uma ação aparece no grupo em que ela foi feita; erro é sempre vermelho.

**Ordem dos estilos.** Ao entrar pelo login, o navegador pode inserir os arquivos de CSS em outra ordem. Por isso, uma regra
que substitui a de outro arquivo precisa vencer pela especificidade, não por vir depois. Os arquivos importados em
`operations.tsx` dependem da ordem entre si: não importe nenhum deles num diálogo carregado com `dynamic`, senão o Next os
separa (foi assim que o botão "Sugerir rotas" às vezes sumia no celular).
