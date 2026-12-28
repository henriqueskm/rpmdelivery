package com.rpmdelivery.courier.work

import android.Manifest
import android.app.Application
import androidx.compose.ui.test.*
import androidx.test.core.app.ApplicationProvider
import com.rpmdelivery.courier.shift.ShiftService
import org.robolectric.Shadows.shadowOf
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.AuthCopy
import com.rpmdelivery.courier.auth.AuthScreen
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.theme.CourierTheme
import com.rpmdelivery.courier.ui.theme.ThemeMode
import com.rpmdelivery.courier.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import java.time.LocalDate
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WorkScreensTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val fake = FakeWork()
    private val auth = FakeAuth().apply { current = completeProfile }
    private lateinit var controller: AuthController
    private lateinit var work: WorkController
    @After fun cleanup() { scope.cancel(); ThemePreference.reset() }

    private val app: Application get() = ApplicationProvider.getApplicationContext()
    private fun show(grant: Boolean = true) {
        // Robolectric never answers a permission dialog: the flows run as if the courier had allowed them.
        if (grant) {
            shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS,
                Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            // The phone at the store, as a fresh GPS reading: "Cheguei" sends where it is (since 1.0.3).
            val manager = app.getSystemService(android.content.Context.LOCATION_SERVICE) as android.location.LocationManager
            shadowOf(manager).setProviderEnabled(android.location.LocationManager.GPS_PROVIDER, true)
            shadowOf(manager).setLastKnownLocation(android.location.LocationManager.GPS_PROVIDER,
                android.location.Location(android.location.LocationManager.GPS_PROVIDER).apply {
                    latitude = -23.0058; longitude = -46.8389; accuracy = 8f; time = System.currentTimeMillis()
                })
        }
        controller = AuthController(auth, scope)
        // Long interval: the test drives each read, no timer fires during it.
        work = WorkController(fake, scope, onExpired = { controller.sessionExpired() }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { controller.restore() }
    }
    private fun reload() { compose.runOnIdle { work.refresh() }; compose.waitForIdle() }
    private fun node(text: String, substring: Boolean = false) = compose.onNodeWithText(text, substring = substring).performScrollTo()
    /** Drags the thumb from its resting place to [share] of the track width. */
    private fun swipe(label: String, share: Float = 1f) {
        node(label).performTouchInput { swipeRight(startX = left + 32f, endX = left + (width - 1) * share, durationMillis = 400) }
        compose.waitForIdle()
    }

    @Test fun courierAsksForShiftWaitsInLineRunsTheRouteAndComesBack() {
        show()
        node("Onde você vai rodar hoje?").assertIsDisplayed()
        captureEvidence(compose, "work-01-stores-390")
        assertNull("no shift, no service", shadowOf(app).peekNextStartedService())
        node("Pedir turno").assertHeightIsAtLeast(48.dp).performClick()
        node("Aguardando a loja aprovar").assertIsDisplayed()
        node("Cancelar pedido de turno").assertIsDisplayed()
        // An open shift starts the shift service, which rings when the store answers.
        assertEquals(ShiftService::class.java.name, shadowOf(app).nextStartedService.component!!.className)

        fake.approve(); reload()
        node("1º").assertIsDisplayed()
        node("Você é o próximo").assertIsDisplayed()
        node("A próxima rota é sua").assertIsDisplayed()
        compose.onNodeWithContentDescription("Loja Cozinha da Vila").assertExists()
        compose.onNodeWithText("Turno pedido em Cozinha da Vila. Aguarde a loja aprovar.").assertDoesNotExist()
        captureEvidence(compose, "work-02-queue-390")

        fake.assign(); reload()
        node("Rota em preparação").assertIsDisplayed()
        node("A loja está separando os pedidos. Aguarde a liberação da retirada.").assertIsDisplayed()
        compose.onNodeWithText("Deslize para iniciar a rota").assertDoesNotExist()
        // What the route needs is said early, while the store prepares it.
        node("Leve com você").assertIsDisplayed()
        node("Maquininha: 1 entrega no cartão ou Pix").assertIsDisplayed()
        node("Troco: R$ 47,10 para 1 entrega em dinheiro").assertIsDisplayed()
        compose.onNodeWithText("Peguei a maquininha").assertDoesNotExist()

        fake.release(); reload()
        // A card on the route: the courier says they took the card machine before the swipe shows up.
        compose.onNodeWithText("Deslize para iniciar a rota").assertDoesNotExist()
        node("Marque que pegou a maquininha para iniciar a rota.").assertIsDisplayed()
        captureEvidence(compose, "work-03-released-390")
        node("Peguei a maquininha").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        // Starting cannot be undone: a tap does nothing, the swipe starts.
        node("Deslize para iniciar a rota").assertHeightIsAtLeast(64.dp).performClick()
        assertFalse(fake.calls.any { it.startsWith("start_route") })
        swipe("Deslize para iniciar a rota")
        node("Minha rota").assertIsDisplayed()
        node("Entrega 1 de 2").assertIsDisplayed()
        compose.onNode(hasText("Helena Prado") and hasAnyAncestor(hasTestTag("next-stop"))).performScrollTo().assertIsDisplayed()
        node("Pedido #1048").assertIsDisplayed()
        node("Observação: Portão azul, tocar duas vezes").assertIsDisplayed()
        // At the door: how much to collect, and how.
        compose.onNode(hasText("Cobrar R$ 45,90 no cartão") and hasAnyAncestor(hasTestTag("next-stop"))).performScrollTo().assertIsDisplayed()
        compose.onNode(hasText("Na maquininha") and hasAnyAncestor(hasTestTag("next-stop"))).assertIsDisplayed()
        assertTrue(fake.calls.contains("start_route:2"))
        assertEquals(1, fake.notified)
        captureEvidence(compose, "work-04-next-stop-390")

        // Delivered: a stray tap or a swipe let go halfway does nothing; the full swipe delivers.
        node("Deslize para confirmar a entrega").performClick()
        swipe("Deslize para confirmar a entrega", share = 0.5f)
        assertFalse(fake.calls.any { it.startsWith("complete_delivery") })
        node("Entrega 1 de 2").assertIsDisplayed()
        // Two thirds of the way is enough (it used to take the phone's edge): the thumb follows the finger.
        swipe("Deslize para confirmar a entrega", share = 0.7f)
        assertTrue(fake.calls.contains("complete_delivery:d-1"))
        node("Entrega 2 de 2").assertIsDisplayed()
        compose.onNode(hasText("Igor Nunes") and hasAnyAncestor(hasTestTag("next-stop"))).performScrollTo().assertIsDisplayed()
        compose.onNode(hasText("Cobrar R$ 52,90 em dinheiro") and hasAnyAncestor(hasTestTag("next-stop"))).performScrollTo().assertIsDisplayed()
        compose.onNode(hasText("Troco para R$ 100,00: devolva R$ 47,10") and hasAnyAncestor(hasTestTag("next-stop"))).assertIsDisplayed()

        // A failure needs a reason, and a written report for "Outro motivo".
        node("Não consegui entregar").performClick()
        compose.onNodeWithText("Deslize para confirmar a entrega").assertDoesNotExist()
        node("Enviar para a loja").assertIsNotEnabled()
        node("Voltar").performClick()
        node("Não consegui entregar").performClick()
        node("Outro motivo").performClick()
        node("Enviar para a loja").assertIsNotEnabled()
        node("O que aconteceu? (obrigatório)").performTextInput("Portão fechado")
        captureEvidence(compose, "work-05-failure-390")
        node("Enviar para a loja").assertIsEnabled().performClick()
        assertTrue(fake.calls.contains("report_delivery_failure:d-2:OTHER:Portão fechado"))

        node("Volte para a loja").assertIsDisplayed()
        node("1 entregue · 1 para devolver na loja").assertIsDisplayed()
        captureEvidence(compose, "work-06-returning-390")
        // Refused far from the store: the reason shows under the swipe, once, not only at the top of the screen.
        val far = WorkCopy.far(WorkProblem.FAR_FROM_STORE, 2900)
        fake.failOnce("arrive_at_store", WorkProblem.fromServer("RPM_FAR_FROM_STORE 2900"))
        swipe("Deslize quando chegar na loja")
        compose.onAllNodesWithText(far).assertCountEquals(1)
        node(far).assertIsDisplayed()
        node("Volte para a loja").assertIsDisplayed()
        // The thumb slides back a moment after the answer, ready for another try (it used to stay at the end).
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        // TalkBack cannot swipe: its double tap runs the control's click action.
        node("Deslize quando chegar na loja").assert(hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        node("Você está na fila").assertIsDisplayed()
        node("2º").assertIsDisplayed()
        node("1 motoboy na sua frente").assertIsDisplayed()
        node("Chegada registrada. Você voltou para a fila.").assertIsDisplayed()

        // Ending the shift is a quiet link that asks first: a stray tap keeps the courier in line.
        node("Encerrar turno").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Encerrar o turno?").assertIsDisplayed()
        captureEvidence(compose, "work-09-end-shift-390")
        compose.onNodeWithText("Continuar na fila").performClick()
        assertFalse(fake.calls.contains("end_shift"))
        node("Você está na fila").assertIsDisplayed()
        node("Encerrar turno").performClick()
        compose.onNodeWithText("Sim, encerrar").performClick()
        node("Onde você vai rodar hoje?").assertIsDisplayed()
    }

    @Test fun approvedFromHomeComesToTheStoreAndSwipesIntoTheLine() {
        fake.home = fake.home.copy(shift = Shift("s-1", fake.store.restaurantId, fake.store.name, "AVAILABLE", null, onTheWay = true))
        show()
        node("Turno aprovado").assertIsDisplayed()
        node("Venha para a loja. Você entra na fila quando chegar.").assertIsDisplayed()
        node("Com a localização ligada, a chegada é registrada sozinha.").assertIsDisplayed()
        compose.onNodeWithText("Você está na fila").assertDoesNotExist()
        captureEvidence(compose, "work-16-on-the-way-390")
        swipe("Deslize quando chegar na loja")
        assertTrue(fake.calls.contains("arrive_for_shift"))
        node("3º").assertIsDisplayed()
        node("2 motoboys na sua frente").assertIsDisplayed()
        node("Você está na fila").assertIsDisplayed()
    }

    @Test fun storeClosingTheDayTellsTheCourierWhyTheShiftIsGone() {
        show()
        node("Pedir turno").performClick()
        fake.approve(); reload()
        node("Você é o próximo").assertIsDisplayed()
        fake.closeDay(); reload()
        node("Onde você vai rodar hoje?").assertIsDisplayed()
        compose.onNode(hasTestTag("shift-ended-by-store")).performScrollTo().assertIsDisplayed()
        compose.onNode(hasText("Cozinha da Vila encerrou seu turno às", substring = true)).assertIsDisplayed()
        captureEvidence(compose, "work-12-shift-ended-by-store-390")
    }

    @Test fun storeRefusalIsReadableAndNoStoreExplainsTheInvite() {
        fake.home = fake.home.copy(stores = listOf(Store("r-2", "Pizzaria Sintética", "PENDING")))
        show()
        node("Nenhuma loja aprovada").assertIsDisplayed()
        node("Pizzaria Sintética").assertIsDisplayed()
        node("Aguardando a loja aprovar seu vínculo.").assertIsDisplayed()
        fake.home = fake.home.copy(stores = listOf(fake.store))
        fake.failOnce("request_shift", WorkProblem.refused("RPM_SHIFT_OPEN_ELSEWHERE"))
        reload()
        node("Pedir turno").performClick()
        node(WorkCopy.forCode("RPM_SHIFT_OPEN_ELSEWHERE")).assertIsDisplayed()
    }

    @Test fun sideMenuOpensEachPartAndSignsOutAfterConfirming() {
        fake.home = fake.home.copy(
            stores = listOf(fake.store.copy(phone = "+5511987650099", address = "Rua Loja 9, Itatiba", latitude = -23.0059, longitude = -46.839),
                Store("r-2", "Pizzaria Sintética", "PENDING")),
            refusedStores = listOf(RefusedStore("r-3", "Lanches Sintéticos", "REJECTED", "2026-11-20T15:00:00+00:00")),
            shift = Shift("shift-1", "r-1", "Cozinha da Vila", "AVAILABLE", 2, "2026-11-14T13:42:00+00:00"))
        show()
        fun menu() { compose.onNodeWithContentDescription("Abrir menu").performClick(); compose.waitForIdle() }
        fun pick(label: String) { compose.onNodeWithText(label).performScrollTo().performClick(); compose.waitForIdle() }
        // Each part has its own way back to Início, where the menu is.
        fun back() { compose.onNodeWithContentDescription("Voltar ao início").assertHeightIsAtLeast(48.dp).performClick(); compose.waitForIdle() }

        menu()
        compose.onNodeWithText("Pessoa sintética").assertIsDisplayed()
        compose.onNodeWithText("Em turno · Cozinha da Vila").assertIsDisplayed()
        compose.onNodeWithContentDescription("1 aguardando").assertIsDisplayed()
        captureEvidence(compose, "work-13-menu-390")

        pick("Estabelecimentos")
        node("Aguardando a loja aprovar").assertIsDisplayed()
        // The approved store: its address, a call and the way there.
        node("Rua Loja 9, Itatiba").assertIsDisplayed()
        compose.onNodeWithContentDescription("Ligar para Cozinha da Vila").assertHeightIsAtLeast(48.dp)
        compose.onNodeWithContentDescription("Como chegar em Cozinha da Vila").assertHeightIsAtLeast(48.dp)
        node("Ler convite de outra loja").assertIsDisplayed()
        captureEvidence(compose, "work-14-stores-390")
        // A refused link, apart and closed until asked for, with what to do.
        compose.onNodeWithText("Lanches Sintéticos").assertDoesNotExist()
        node("Vínculos recusados").assertIsDisplayed().performClick()
        compose.waitForIdle()
        node("Recusado desde", substring = true).assertIsDisplayed()
        node("Se foi engano, fale com a loja e peça um novo convite.").assertIsDisplayed()
        // Back returns to Início, where the line is.
        back()
        node("Você está na fila").assertIsDisplayed()

        menu(); pick("Meu cadastro")
        // No photo yet: the initials hold its place, and the button adds one.
        compose.onNodeWithContentDescription("Sem foto").assertIsDisplayed()
        node("PS").assertIsDisplayed()
        compose.onNodeWithContentDescription("Adicionar foto").assertHeightIsAtLeast(48.dp)
        compose.onNodeWithText("Remover foto").assertDoesNotExist()
        assertTrue("the photo is read when Meu cadastro opens", fake.calls.contains("photo"))
        captureEvidence(compose, "work-15-profile-photo-390")
        node("(11) 98765-4321").assertIsDisplayed()
        node("ABC1D23").assertIsDisplayed()
        // The explanations wait under the "?".
        val explanation = compose.onNodeWithText("É o que a loja vê ao aprovar seu vínculo.", substring = true)
        explanation.assertDoesNotExist()
        compose.onNodeWithContentDescription("Sobre Meu cadastro").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        explanation.assertIsDisplayed()
        back(); menu(); pick("Avisos e permissões")
        node("Notificações").assertIsDisplayed()
        node("Bateria sem restrição").assertIsDisplayed()
        compose.onNodeWithContentDescription("Ativar Bateria sem restrição").performScrollTo().assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-alerts-390")
        back(); menu(); pick("Ajuda")
        // The notes of this version stay in Ajuda, above the questions.
        node("Novidades").assertIsDisplayed().performClick()
        compose.waitForIdle()
        node(RELEASE_NOTES.items.first().first).assertIsDisplayed()
        // One answer open at a time.
        node("Pedi turno e nada aconteceu").performClick()
        node("Como falo com a loja?").performClick()
        compose.waitForIdle()
        node("Durante o turno, toque no balão", substring = true).assertIsDisplayed()
        compose.onNodeWithText("A loja precisa aprovar o turno no painel", substring = true).assertDoesNotExist()
        captureEvidence(compose, "work-help-notes-390")
        back(); menu(); pick("Relatar erro ou sugestão")
        node("Sugestão").performClick()
        node("Enviar para a RPM").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Sua mensagem").performTextInput("Mostrar o troco maior")
        captureEvidence(compose, "work-feedback-390")
        node("Enviar para a RPM").performClick()
        node("Mensagem enviada").assertIsDisplayed()
        assertEquals(listOf("IDEA:Mostrar o troco maior"), fake.feedback.values.toList())
        back()
        node("Você está na fila").assertIsDisplayed()

        menu(); pick("Sair")
        compose.onNodeWithText("Sair da conta?").assertIsDisplayed()
        compose.onNodeWithText("Seu turno em Cozinha da Vila continua aberto na loja, mas este celular para de receber avisos. Se terminou o dia, encerre o turno antes.")
            .assertIsDisplayed()
        assertTrue("nothing happens before confirming", controller.state.value.authenticated)
        compose.onNodeWithText("Sair da conta").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        assertFalse(controller.state.value.authenticated)
    }

    @Test fun courierWithoutStoreTypesTheInviteCodeAndAsksForTheLink() {
        fake.home = fake.home.copy(stores = emptyList())
        show()
        node("Nenhuma loja aprovada").assertIsDisplayed()
        node("Ler QR Code do convite").assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-11-no-store-invite-390")
        node("Digitar o código do convite").performClick()
        compose.onNodeWithText("Código do convite").performTextInput("abc")
        node("Continuar com o código").performClick()
        node("Digite os 20 caracteres do código, com ou sem hífens.").assertIsDisplayed()
        compose.onNodeWithText("Código do convite").performTextClearance()
        compose.onNodeWithText("Código do convite").performTextInput("0123-4567-89AB-CDEF-0123")
        node("Continuar com o código").performClick()
        compose.waitForIdle()
        node("Pizzaria do Bairro").assertIsDisplayed()
        compose.onNodeWithText("Ler QR Code do convite").assertDoesNotExist()
        captureEvidence(compose, "work-12-invite-ready-390")
        node("Pedir vínculo").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        node("Pedido enviado para Pizzaria do Bairro. Quando a loja aprovar, ela aparece aqui.").assertIsDisplayed()
        node("Aguardando a loja aprovar seu vínculo.").assertIsDisplayed()
        compose.onNodeWithText("Pedir vínculo").assertDoesNotExist()
    }

    @Test fun inviteOpenedBeforeSigningInWaitsForTheAccount() {
        auth.current = null
        controller = AuthController(auth, scope)
        work = WorkController(fake, scope, onExpired = { controller.sessionExpired() }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { work.receiveInvite(fake.inviteCode); controller.restore() }
        node("Convite da loja recebido. Entre ou crie sua conta para pedir o vínculo.").assertIsDisplayed()
        auth.current = completeProfile
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
        node("Pizzaria do Bairro").assertIsDisplayed()
    }

    @Test fun earningsButtonDropsTheDayAndOpensTheHistory() {
        fake.historyDays = listOf(HistoryDay(LocalDate.now().toString(), "Cozinha da Vila", 3, 3000, 2100, 5100),
            HistoryDay(LocalDate.now().minusDays(12).toString(), "Cozinha da Vila", 5, 3000, 3500, 6500))
        fun back() { compose.onNodeWithContentDescription("Voltar ao início").performClick(); compose.waitForIdle() }
        fake.home = fake.home.copy(today = Today(3, 3000, 2100, 5100))
        show()
        // Off duty: the top line has the menu only, and no earnings to follow. "Sair" lives in the menu.
        val pill = compose.onNodeWithContentDescription("A receber hoje: R$ 51,00, 3 entregas. Ver o resumo do dia")
        pill.assertDoesNotExist()
        compose.onNodeWithContentDescription("Abrir menu").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        // The closed menu stays composed off screen.
        compose.onNodeWithText("Sair").assertIsNotDisplayed()
        compose.onNodeWithText("Início").assertIsNotDisplayed()
        compose.onNodeWithText("RpmDelivery").assertDoesNotExist()

        // On shift the earnings sit in the middle of the fixed top line.
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "AVAILABLE", 1, "2026-11-14T13:42:00+00:00"))
        reload()
        pill.assertIsDisplayed().assertHeightIsAtLeast(48.dp)

        // Waiting in line: what is missing for the phone to ring, one thing at a time, and the day so far.
        node("O celular pode não tocar").assertIsDisplayed()
        node("O uso de bateria está restrito.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Resolver: Bateria sem restrição").assertHeightIsAtLeast(48.dp)
        node("em entregas", substring = true).assertIsDisplayed()
        node("R$ 21,00", substring = true).assertIsDisplayed()
        node("R$ 30,00", substring = true).assertIsDisplayed()
        captureEvidence(compose, "work-14-queue-blocks-390")
        assertFalse("past days are read only when the history opens", fake.calls.contains("history"))
        // The day's strip opens Ganhos.
        node("em entregas", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("7 dias").assertIsSelected()
        back()
        captureEvidence(compose, "work-11-today-390")
        // The pill drops the day's summary over the top of the screen; the pill again closes it.
        pill.performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-11-today-sheet-390")
        compose.onNodeWithContentDescription("A receber hoje: R$ 51,00, 3 entregas. Fechar o resumo do dia").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").assertDoesNotExist()
        // From the summary, the full history: the week in bars, the last day with earnings open.
        pill.performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").performClick()
        compose.waitForIdle()
        node("3 entregas em 7 dias", substring = true).assertIsDisplayed()
        val today = LocalDate.now()
        compose.onNodeWithContentDescription("${today.dayOfMonth}: R$ 51,00", substring = true).assertIsSelected()
        node("3 entregas · Cozinha da Vila", substring = true).assertIsDisplayed()
        node("Encosta", substring = true).assertIsDisplayed()
        // An older day is only in the 30 days.
        node("30 dias").performClick()
        compose.waitForIdle()
        node("8 entregas em 30 dias", substring = true).assertIsDisplayed()
        node("5 entregas · Cozinha da Vila", substring = true).performClick()
        compose.waitForIdle()
        node("R$ 35,00", substring = true).assertIsDisplayed()
        assertTrue(fake.calls.contains("history"))
        captureEvidence(compose, "work-12-history-390")
        compose.onNodeWithContentDescription("A receber hoje", substring = true).assertDoesNotExist()
        back()
        node("Você é o próximo").assertIsDisplayed()

        // An empty month says so.
        fake.historyDays = emptyList()
        pill.performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").performClick()
        compose.waitForIdle()
        node("Nenhum ganho nos últimos 7 dias.").assertIsDisplayed()
        back()

        // On the route it is still there.
        fake.home = fake.home.copy(today = Today(4, 3000, 2800, 5800),
            shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1",
            stops = fake.home.route!!.stops.mapIndexed { i, stop -> stop.copy(status = if (i == 0) "NEXT" else "ON_ROUTE") }))
        reload()
        node("Minha rota").assertIsDisplayed()
        compose.onNodeWithContentDescription("A receber hoje: R$ 58,00, 4 entregas. Ver o resumo do dia").assertIsDisplayed()
        captureEvidence(compose, "work-13-route-with-earnings-390")
        // On the route too, the summary drops over the route; back closes it.
        compose.onNodeWithContentDescription("A receber hoje: R$ 58,00, 4 entregas. Ver o resumo do dia").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").assertIsDisplayed()
        captureEvidence(compose, "work-13-route-today-sheet-390")
        compose.onNodeWithContentDescription("A receber hoje: R$ 58,00, 4 entregas. Fechar o resumo do dia").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver todos os ganhos").assertDoesNotExist()

        // The route stays put; its stops and the store's phone slide up from the bottom.
        compose.onNodeWithText("Ligar para a loja").assertIsNotDisplayed()
        compose.onNodeWithText("Entregas da rota").assertIsDisplayed().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ligar para a loja").assertIsDisplayed()
        compose.onNodeWithText("Na sequência").assertIsDisplayed()
        node("Minha rota").assertIsDisplayed()
        captureEvidence(compose, "work-15-route-sheet-open-390")
        compose.onNodeWithText("Entregas da rota").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ligar para a loja").assertIsNotDisplayed()
    }

    @Test fun routeWithoutLocationGoesOnAndSaysTheCustomerCannotSeeTheCourier() {
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1",
            stops = fake.home.route!!.stops.mapIndexed { i, stop -> stop.copy(status = if (i == 0) "NEXT" else "ON_ROUTE") }))
        show(grant = false)
        // A card over the route asks for it first (since 1.0.15); "Agora não" leaves the line on the route.
        compose.onNodeWithTag("location-alert").assertIsDisplayed()
        compose.onNodeWithText("Agora não").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        node("O app está sem acesso à localização").assertIsDisplayed()
        node("A loja e o cliente não veem você no mapa.").assertIsDisplayed()
        node("Permitir localização").assertHeightIsAtLeast(48.dp)
        node("Deslize para confirmar a entrega").assertIsDisplayed()
        captureEvidence(compose, "work-10-location-off-390")
    }

    @Test fun expiredSessionReturnsToLoginWithoutTheRoute() {
        show()
        fake.failOnce("home", WorkProblem.expired())
        reload()
        assertEquals(AuthScreen.Login, controller.state.value.screen)
        compose.onNodeWithText(AuthCopy.EXPIRED).assertIsDisplayed()
        compose.onNodeWithText("Onde você vai rodar hoje?").assertDoesNotExist()
    }

    @Test fun storeMessageShowsOnLojaAndTheCourierAnswersInFullScreen() {
        show()
        compose.onNodeWithContentDescription("Conversar com a loja").assertDoesNotExist()
        node("Pedir turno").performClick()
        fake.approve(); fake.storeSays("Pode vir buscar"); reload()
        // The badge on the top line, with a 48 dp target.
        compose.onNodeWithContentDescription("Conversar com a loja, 1 mensagem nova").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Loja: Pode vir buscar", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Conversa do turno").assertIsDisplayed()
        assertTrue("opening it marks it seen", fake.calls.contains("mark_shift_chat_read"))
        captureEvidence(compose, "work-chat-01-open-390")

        // One tap on a quick reply sends it; the store reads it and it gets two ticks.
        compose.onNodeWithText("Estou chegando").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        assertTrue(fake.calls.contains("send_shift_message:Estou chegando"))
        compose.onNodeWithContentDescription("Você: Estou chegando", substring = true).assertIsDisplayed()
        fake.storeReads(); reload()
        compose.onNodeWithContentDescription("Vista pela loja", substring = true).assertIsDisplayed()

        // No internet: the clock until it goes.
        fake.offline = true
        compose.onNodeWithContentDescription("Mensagem").performTextInput("Trânsito na marginal")
        compose.onNodeWithText("Enviar").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Enviando, sem internet por enquanto", substring = true).assertIsDisplayed()
        captureEvidence(compose, "work-chat-02-offline-390")
        fake.offline = false; reload()
        compose.onNodeWithContentDescription("Enviando, sem internet por enquanto", substring = true).assertDoesNotExist()
        assertEquals(1, fake.messages.count { it.body == "Trânsito na marginal" })

        // Back returns to the work, with no badge left.
        compose.onNodeWithText("‹ Voltar").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Conversar com a loja").assertIsDisplayed()
        node("1º").assertIsDisplayed()
    }

    @Test fun theCourierTalksToTheCustomerOfTheStopWithQuickRepliesWhileRiding() {
        fake.customerChats = true
        show()
        node("Pedir turno").performClick()
        fake.approve(); fake.assign(); fake.release(); reload()
        node("Peguei a maquininha").performClick()
        compose.waitForIdle()
        swipe("Deslize para iniciar a rota")
        fake.customerSays("d-1", "Pode deixar na portaria"); reload()

        // No button on the stop: the conversations button on the top line counts what the customer sent.
        compose.onNodeWithContentDescription("Falar com o cliente", substring = true).assertDoesNotExist()
        val conversations = compose.onNodeWithContentDescription("Conversas com a loja e os clientes, 1 mensagem nova")
            .assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-customer-chat-00-stop-390")
        // On the street it opens on "Clientes": the route's customers, with what waits.
        conversations.performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Clientes, 1 mensagem nova").assertIsSelected()
        compose.onNodeWithContentDescription("Loja").assertIsNotSelected()
        val row = compose.onNodeWithContentDescription("Pode deixar na portaria", substring = true).assertHeightIsAtLeast(64.dp)
        captureEvidence(compose, "work-customer-chat-00-list-390")
        row.performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Conversa com o cliente").assertIsDisplayed()
        compose.onNodeWithContentDescription("Cliente: Pode deixar na portaria", substring = true).assertIsDisplayed()
        assertTrue("opening it marks it seen", fake.calls.contains("mark_delivery_chat_read"))
        captureEvidence(compose, "work-customer-chat-01-open-390")

        // Riding: the quick replies only, no typing.
        try {
            Motion.record(8f)
            compose.mainClock.advanceTimeBy(2_100)
            compose.onNodeWithText("Em movimento: só as respostas rápidas. Pare a moto para escrever.").assertIsDisplayed()
            compose.onNodeWithContentDescription("Mensagem").assertDoesNotExist()
            captureEvidence(compose, "work-customer-chat-02-riding-390")
            val rung = fake.notified
            compose.onNodeWithText("Cheguei").assertHeightIsAtLeast(48.dp).performClick()
            compose.waitForIdle()
            assertTrue(fake.calls.contains("send_delivery_message:Cheguei"))
            assertTrue("the customer's browser rings now, not on the next dispatch", fake.notified > rung)
            fake.customerReads("d-1"); reload()
            compose.onNodeWithContentDescription("Vista pelo cliente", substring = true).assertIsDisplayed()

            // Stopped: typing comes back.
            Motion.record(0f)
            compose.mainClock.advanceTimeBy(2_100)
            compose.onNodeWithContentDescription("Mensagem").performTextInput("Estou no portão azul")
            compose.onNodeWithText("Enviar").performClick()
            compose.waitForIdle()
            assertEquals(1, fake.customerMessages["d-1"]!!.count { it.body == "Estou no portão azul" })
        } finally { Motion.record(0f, atMillis = 0) }

        // "‹ Voltar" goes back to the customers; "Loja" is the shift's conversation; out again, the route.
        compose.onNodeWithText("‹ Voltar").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Clientes").assertIsSelected()
        compose.onNodeWithContentDescription("Loja").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Nenhuma mensagem ainda. Fale com a loja por aqui.").assertIsDisplayed()
        compose.onNodeWithText("‹ Voltar").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Conversas com a loja e os clientes").assertIsDisplayed()
    }

    @Test fun theCourierPicksDarkModeInTheMenuAndItStaysOnThePhone() {
        fake.customerChats = true
        fake.home = fake.home.copy(today = Today(3, 3000, 2100, 5100))
        show()
        node("Pedir turno").performClick()
        fake.approve(); reload()

        // "Aparência" in the menu, following the phone at first.
        compose.onNodeWithContentDescription("Abrir menu").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Igual ao celular").performScrollTo().assertIsSelected()
        val dark = compose.onNodeWithText("Escuro")
        dark.assertIsNotSelected().assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-dark-00-choose-390")
        dark.performClick()
        compose.waitForIdle()
        assertEquals(ThemeMode.Dark, ThemePreference.mode(app).value)
        dark.assertIsSelected()
        captureEvidence(compose, "work-dark-01-menu-390")
        // Kept on the phone: a new start reads it back.
        ThemePreference.reset()
        assertEquals(ThemeMode.Dark, ThemePreference.mode(app).value)
        node("Início").performClick()
        compose.waitForIdle()
        captureEvidence(compose, "work-dark-02-queue-390")

        // The route, the day's summary and the conversations, all in the dark.
        fake.assign(); fake.release(); reload()
        node("Peguei a maquininha").performClick()
        compose.waitForIdle()
        captureEvidence(compose, "work-dark-03-pickup-390")
        swipe("Deslize para iniciar a rota")
        fake.customerSays("d-1", "Pode deixar na portaria"); reload()
        captureEvidence(compose, "work-dark-04-route-390")
        compose.onNodeWithContentDescription("A receber hoje", substring = true).performClick()
        compose.waitForIdle()
        captureEvidence(compose, "work-dark-05-today-390")
        compose.onNodeWithContentDescription("Fechar o resumo do dia", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Conversas com a loja e os clientes, 1 mensagem nova").performClick()
        compose.waitForIdle()
        captureEvidence(compose, "work-dark-06-customers-390")
        compose.onNodeWithContentDescription("Pode deixar na portaria", substring = true).performClick()
        compose.waitForIdle()
        captureEvidence(compose, "work-dark-07-chat-390")

        // Back to the phone's own mode, which the app follows from then on.
        compose.onNodeWithText("‹ Voltar").performClick()
        compose.onNodeWithText("‹ Voltar").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Abrir menu").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Igual ao celular").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(ThemeMode.System, ThemePreference.mode(app).value)
        compose.onNodeWithText("Escuro").assertIsNotSelected()
    }

    @Test fun aDeliveredStopShowsItsCheckThenTheNextComesInAndTheEarningsCountUp() {
        fake.home = fake.home.copy(today = Today(3, 3000, 2100, 5100))
        show()
        node("Pedir turno").performClick()
        fake.approve(); fake.assign(); fake.release(); reload()
        node("Peguei a maquininha").performClick()
        compose.waitForIdle()
        swipe("Deslize para iniciar a rota")
        compose.onNode(hasTestTag("next-stop") and hasAnyDescendant(hasText("Helena Prado"))).assertExists()
        captureEvidence(compose, "work-motion-00-before-390")

        // The delivery pays R$ 7,00: the next read of the day says so.
        fake.home = fake.home.copy(today = Today(4, 3000, 2800, 5800))
        val confirm = node("Deslize para confirmar a entrega")
        compose.mainClock.autoAdvance = false
        confirm.performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(350)
        // The ✓ over the stop that ended, and the pill counting with "+R$ 7,00" beside it.
        compose.onNode(hasTestTag("stop-done") and hasText("Entregue", substring = true)).assertExists()
        compose.onNodeWithText("+R$ 7,00").assertExists()
        captureEvidence(compose, "work-motion-01-delivered-390")
        compose.mainClock.advanceTimeBy(500)
        captureEvidence(compose, "work-motion-02-next-coming-390")
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()

        // Settled: the next stop, the value of the day, and the ✓ gone.
        compose.onNodeWithTag("stop-done").assertDoesNotExist()
        compose.onNode(hasTestTag("next-stop") and hasAnyDescendant(hasText("Igor Nunes"))).assertExists()
        compose.onNodeWithContentDescription("A receber hoje: R$ 58,00, 4 entregas. Ver o resumo do dia").assertIsDisplayed()
        compose.onNodeWithText("R$ 58,00").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(2_000)
        compose.onNodeWithText("+R$ 7,00").assertDoesNotExist()
        captureEvidence(compose, "work-motion-03-next-390")
    }
}
