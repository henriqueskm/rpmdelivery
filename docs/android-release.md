# App do motoboy: versão final (release)

O app real é o **RpmDelivery Motoboy** (`com.rpmdelivery.courier`), assinado com a chave definitiva.
A versão de teste continua sendo `com.rpmdelivery.courier.demo` ("RpmDelivery · Prévia"), com a chave de
debug. As duas podem ficar instaladas no mesmo celular.

| | Teste (debug) | Final (release) |
|---|---|---|
| Pacote | `com.rpmdelivery.courier.demo` | `com.rpmdelivery.courier` |
| Nome na tela | RpmDelivery · Prévia | RpmDelivery Motoboy |
| Versão | `1.0.0-preview` | `1.0.0` (versionCode 4) |
| Assinatura | chave debug do PC | chave definitiva, fora do projeto |
| Demonstração com dados fictícios | aparece | escondida |

## 1. Criar a chave (uma vez só)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\android-release-key.ps1
```

- **Onde fica:** em `%USERPROFILE%\.rpmdelivery\courier-release`, com `rpm-courier-release.jks`, `signing.properties` (as senhas, geradas ao acaso) e `fingerprint.txt`.
- **Nada disso entra no projeto.** O `.gitignore` também recusa `*.jks` e `*.keystore`.
- **Faça backup da pasta em dois lugares**, por exemplo um pen drive e uma nuvem particular. Sem a chave:
  - o app instalado não aceita atualização;
  - não dá para registrar o app no Google.
- **O script não roda de novo** se a chave já existe.
- **A impressão digital SHA-256 é pública.** Ela vai para:
  - `public/.well-known/assetlinks.json`, para o link de convite abrir o app;
  - o registro do app no Google.

## 2. Montar o APK final

```powershell
cd android\courier
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\jbr-21.0.11"
.\gradlew.bat :app:assembleRelease
```

- **Endereço e chave pública do Supabase:** vêm de `auth.local.properties`, como na versão de teste. Só a publishable key é aceita.
- **Arquivo gerado:** `app/build/outputs/apk/release/app-release.apk`.
- **Sem a pasta da chave,** o build gera `app-release-unsigned.apk`, que não instala.
- **Chave em outro lugar:** indique o arquivo com `-PRPM_RELEASE_SIGNING=<caminho>\signing.properties`.
- **Sem encolhimento de código (R8) por enquanto:** o supabase-kt e o Ktor precisam de regras próprias, e isso só deve ser ligado depois de testado num celular.

Para cada nova versão, aumente `versionCode` e `versionName` em `android/courier/app/build.gradle.kts`.

## 3. Distribuir

Desde 30/09/2026, no Brasil, o Android em celulares certificados exige desenvolvedor verificado, mas **por enquanto só para apps instalados por lojas participantes**: Google Play, Galaxy Store (Samsung), GetApps (Xiaomi), OPPO, vivo, HONOR e Palm Store. O APK baixado pelo navegador ainda fica fora da regra; o Google prevê levar a verificação a todos os caminhos de instalação em 2027. Ver a [verificação de desenvolvedores do Android](https://developer.android.com/developer-verification/guides) e o [anúncio de junho de 2026](https://android-developers.googleblog.com/2026/06/android-developer-verification.html).

**Hoje, na prática:** o link do APK instala em qualquer celular, mesmo fora da lista de aparelhos autorizados (testado em 06/12/2026 num celular não cadastrado). O Android só mostra o aviso do Play Protect para app de fora da loja, e o motoboy toca em "Instalar mesmo assim". Quem decide quem trabalha é o convite da loja, não a instalação: sem convite, o app não mostra rota, pedido nem dado de cliente.

Quando a regra valer também para o APK por link:

| Caminho | Custo | Para o motoboy |
|---|---|---|
| **Teste interno da Google Play** | US$ 25, uma vez (conta da Play Console, com documento) | Instala e atualiza pela Play Store, por convite (até 100 pessoas) |
| **Distribuição limitada** (Android Developer Console) | Grátis, sem documento | APK por link, em até 50 aparelhos autorizados (o console mostra 50; a documentação do Google fala em 20) |
| **Conta completa** (Android Developer Console) | US$ 25, uma vez, com documento | APK por link em qualquer aparelho |
| **Sem registro** | Grátis | APK por link com o "fluxo avançado" no celular, ou instalação por cabo (ADB) |

**Escolha do piloto: distribuição limitada.** O pacote já está registrado, então a mudança de 2027 não pega o app de surpresa.
- **Cadastro dos celulares:** cada celular de motoboy entra na lista uma vez, por convite (QR Code ou link), com o aceite no próprio celular. Hoje isso não é obrigatório para instalar; passa a ser quando a regra valer para o APK por link.
- **Atualizações:** fora da Play Store, o app não se atualiza sozinho. Cada versão nova precisa de:
  - mais um no `versionCode`;
  - a assinatura com a mesma chave;
  - publicação no mesmo link.

  O motoboy baixa e instala por cima, sem perder a conta nem os dados.
- **Aviso dentro do app:** quem já tem uma versão com o aviso vê "Versão nova do app" no Início, com o botão "Atualizar". O app baixa o APK e abre o instalador do Android, que pede a confirmação do motoboy.
  - **Como ele descobre:** ao abrir, no máximo uma vez por hora, o app lê para onde aponta o link fixo (`releases/latest/download/RpmDelivery-Motoboy.apk`). Basta publicar a release como **Latest**, com a tag `motoboy-vX.Y.Z` e o arquivo `RpmDelivery-Motoboy.apk`. Uma tag ou um nome diferente deixa o aviso sem aparecer.
  - **Quando não aparece:** com rota na mão, porque instalar fecha o app e pararia o GPS. O app de teste (`.demo`) também não mostra.
  - **Primeira vez:** o Android pede para permitir que o RpmDelivery instale apps. O cartão leva à tela certa.
  - **Na fila:** depois de instalar, uma notificação chama o motoboy para abrir o app de novo; até lá, os avisos da fila não chegam.
  - **Se falhar:** o cartão oferece tentar de novo ou baixar pelo navegador.

Em todos os caminhos com registro, o pacote `com.rpmdelivery.courier` é registrado com a impressão digital da chave, e é preciso provar que se tem a chave assinando um APK.

## Política de privacidade

- **Página:** `https://rpmdelivery.vercel.app/privacidade` (`app/privacidade/page.tsx`). O app abre essa página pelo menu (☰ → "Política de privacidade").
- **Responsável e e-mail:** ficam em `features/legal/privacy-contact.ts`.

O que a página diz segue o que o sistema faz:
- **Cadastro do motoboy:** nome, e-mail, celular e moto (modelo, placa e cor), em `SupabaseCourierAuth.kt`.
- **Localização:** só na rota, com o aviso fixo do serviço. Sem localização em segundo plano (`AndroidManifest.xml`).
- **Câmera:** só para ler o QR do convite.
- **Link de acompanhamento:** vale 24 h depois da entrega ou do cancelamento (`docs/delivery-core-commands.md`).
- **Backup:** o app não guarda cópia de segurança (`allowBackup="false"`).

**Falta para a Play Store:** a Google Play exige que quem cria conta no app possa pedir a exclusão dentro do app e por uma página na web. Hoje a exclusão é pedida por e-mail, pela política.
