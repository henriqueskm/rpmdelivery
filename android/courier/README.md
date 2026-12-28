# RpmDelivery · Motoboy Android

Aplicativo nativo Kotlin + Jetpack Compose + Material 3, isolado do Next.js.
RPM-ANDROID-002 adiciona Auth real e conclusão do cadastro via RPC existente.
Com o cadastro completo, a tela inicial usa os dados reais: pedir turno, fila, rota, entregas,
ocorrências e volta à loja (ver [fatia 6](../../docs/delivery-core-commands.md)). A prévia de Minha rota com dados
fictícios continua disponível na tela de boas-vindas.

Sem configuração, o APK abre, permite conhecer a prévia e informa que login/cadastro
não estão conectados. Nenhum usuário remoto é criado pelos testes ou pelo build.

## Executar

1. Abrir esta pasta (`android/courier`) no Android Studio, com JDK **17**.
2. Instalar SDK Platform **36**, Build Tools **35.0.0**, aceitar licenças e sincronizar.
3. Usar Android **8.0/API 26+**. Nenhuma configuração web/`.env.local` é utilizada.
4. Para homologação autorizada de Auth: copiar `auth.local.properties.example` para
   `auth.local.properties` (ignorado), preenchendo somente a publishable key pública.
   Não colocar senha de usuário, banco ou chave privilegiada. Consultar os
   [contratos, segurança e configuração de redirect](docs/authentication.md).
5. Confirmação por deep link depende da allowlist/template hospedados. Esta PR
   não os modifica. Confirmação no e-mail + login manual continua alternativa.

```powershell
.\gradlew.bat :app:assembleDebug
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug
```

Linux/macOS: `bash ./gradlew :app:assembleDebug :app:testDebugUnitTest :app:lintDebug`.
APK em `app/build/outputs/apk/debug/app-debug.apk`. Instalar em aparelho de teste
com `adb install -r <apk>`, se a assinatura instalada for a mesma. O CI utiliza
chave debug efêmera; não desinstalar uma versão com dados importantes sem avaliar
as consequências. A versão de teste mantém o App ID `com.rpmdelivery.courier.demo`, rótulo
“RpmDelivery · Prévia”. A versão final é `com.rpmdelivery.courier` (“RpmDelivery Motoboy”), assinada com a
chave definitiva fora do projeto: ver [versão final](../../docs/android-release.md).

## Ferramentas

AGP **8.13.2**, Gradle **8.14.6**, JDK **17**, Kotlin/Compose compiler **2.3.20**,
Compose BOM **2026.02.01**, Activity Compose **1.13.1**. Compile/target SDK36, min26.
O BOM 2026.09/Compose1.12 exige outra coorte AGP/SDK e não integra esta base.
Wrapper e distribuição possuem SHA-256 verificado/fixado. Nenhuma versão dinâmica.

Auth/PostgREST supabase-kt **3.6.0**, engine Ktor OkHttp **3.4.3**. Sem Storage,
Realtime, mapas, GPS, Room, WorkManager, DI ou bibliotecas pesadas de navegação.
Permissões: INTERNET, notificações, localização "durante o uso" (nunca em segundo plano) e serviço em
primeiro plano (`specialUse` na fila, `location` na rota). Ver [fatia 7](../../docs/delivery-core-commands.md).
O mapa da rota é uma imagem parada pedida ao servidor, sem SDK de mapa: ver [mapa da rota](../../docs/courier-route-map.md).
Tema claro, cores, raio minimalista, máscara de celular e catálogo da PR #22 preservados.

Lint mantém `warningsAsErrors`; `OldTargetApi` e `AndroidGradlePluginVersion` (Gradle 8.14.7 saiu
em nov/2026; o 8.14.6 segue fixado por SHA-256) continuam informativos pela coorte
AGP8.13/SDK36 validada. Sem baseline ou supressão global. Reavaliar antes de release.
Os avisos locais de versões mais recentes da coorte Auth/Ktor e do Robolectric 4.17 são
documentados em [autenticação](docs/authentication.md); não alteram os demais gates.
[Compatibilidade oficial AGP](https://developer.android.com/build/releases/agp-8-13-0-release-notes).

## Organização

```text
app/src/main/java/com/rpmdelivery/courier/
  MainActivity.kt       # Activity, ciclo de vida e entrega do callback
  auth/                 # contratos, SDK, controller, ViewModel, storage Keystore
  registration/         # celular e catálogo locais, sem rede
  work/                 # turno e rota reais: leitura, comandos, controller, avisos, lote de GPS
  shift/                # serviço do turno: notificação fixa, avisos e GPS da rota
  demo/                 # fixture separada de rota e validação de campos
  ui/CourierApp.kt      # navegação e estados do fluxo conectado
  ui/components/        # marca, campos, ações e sugestões
  ui/screens/           # conta, perfil, boas-vindas, turno/rota reais e rota demonstrativa
  ui/theme/             # design aprovado
app/src/debug/          # previews puros, sem inicializar Auth
app/src/test/           # mocks, contratos HTTP, domínio, segurança, Compose
```

As antigas telas/formulários demonstrativos da PR #22 foram movidos para fixtures
em `src/test`; não entram no APK e não criam um caminho alternativo de falso login.
Seus testes de máscara, catálogo, teclado e layout continuam como regressão, junto
com testes do fluxo atual. Não inferir cobertura de Auth a partir dessas fixtures.

### Som dos avisos

`app/src/main/res/raw/rpm_aviso.wav` (desde 1.0.3) é uma moto dando partida seguida de um
"plim". A moto é uma gravação real: "Motorcycle" (nº 0281, autor DenisChardonnet) do
BigSoundBank, <https://bigsoundbank.com/motorcycle-s0281.html>, licença CC0 (domínio
público; uso comercial e em apps permitido, crédito não exigido). Trecho usado: 0,05 s a
2,05 s, mono, 44,1 kHz/16 bits, entrada de 10 ms e saída de 0,35 s. O "plim" é sintetizado
por cima, a partir de 1,80 s: 1568 Hz + oitava, decaimento exponencial, 0,40 s a mais no fim.
O canal "avisos_rpm" usa esse arquivo; para trocar o som é preciso um novo ID de canal.

## Validação e limites

Ver [autenticação](docs/authentication.md) para resultados, evidências e homologação.
[VALIDATION.md](VALIDATION.md) e [cadastro 001B](docs/registration.md) preservam o
registro histórico da fundação. O pipeline gera APK debug e relatórios por sete dias.
Robolectric renderiza Compose e testa interações sem emulador: não equivale a
aparelho real, teclado/IME real, TalkBack ou Keystore em hardware.

O navegador integrado e Playwright validam o projeto web, não executam APKs.
Não se usa uma réplica HTML como evidência de Android. Testes conectados de Auth,
confirmação e rotas reais dependem de autorização e homologação próprias.

## Ocorrência na última entrega

Quando a entrega que falhou era a última da rota, o app espera a loja decidir ("A loja está decidindo…"). Enquanto espera, cada leitura chama `settle_courier_route`, tanto com a tela aberta quanto pelo serviço do turno com o celular no bolso. Se a loja não decidir em 10 minutos, o servidor fecha a ocorrência e a rota passa para "Volte para a loja".
