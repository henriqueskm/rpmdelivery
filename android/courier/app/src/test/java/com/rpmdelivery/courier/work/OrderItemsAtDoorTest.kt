package com.rpmdelivery.courier.work

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.theme.CourierTheme
import com.rpmdelivery.courier.ui.theme.ThemeMode
import com.rpmdelivery.courier.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Fictional order: a burger with options, fries and a drink (the drink is what gets forgotten). */
internal val DOOR_ITEMS = listOf(
    OrderItem(2, "X-Bacon Artesanal", listOf("Ponto: Ao ponto", "Obs.: Sem picles em um dos lanches.")),
    OrderItem(1, "Porção Batata Rústica", listOf("Molho: Maionese verde")),
    OrderItem(1, "Guaraná Antarctica 2L"),
)

/** "Confira com o cliente": the order's items open at the door so a forgotten item is noticed there. */
@OptIn(ExperimentalCoroutinesApi::class)
class OrderItemsAtDoorTest {
    @Test fun theRouteCarriesEachStopsItemsAndSkipsWhatItCannotRead() {
        val route = Json.parseToJsonElement("""{"routeId":"r","status":"ON_ROUTE","version":1,"nextDeliveryId":"a",
            "stops":[{"deliveryId":"a","status":"NEXT","items":[{"quantity":2,"name":" X-Salada ","details":["Sem cebola",3,null,""]},
              {"quantity":500,"name":"Suco"},{"name":""},"x",{"quantity":1}]},
            {"deliveryId":"b","status":"ON_ROUTE","items":null},{"deliveryId":"c","status":"ON_ROUTE"}]}""") as JsonObject
        val stops = parseRoute(route).stops
        assertEquals(listOf(OrderItem(2, "X-Salada", listOf("Sem cebola")), OrderItem(1, "Suco")), stops[0].items)
        // No list (typed in the panel, or an older server): nothing opens at the door.
        assertEquals(emptyList<OrderItem>(), stops[1].items)
        assertEquals(emptyList<OrderItem>(), stops[2].items)
    }

    @Test fun theStoreReadsTheOrderTheCustomerAndWhatIsMissing() {
        val check = ItemsCheck("d-1", "Helena Prado", "1048", DOOR_ITEMS)
        assertEquals("Faltou item no pedido #1048 (Helena Prado): 1x Guaraná Antarctica 2L.", missingMessage(check, DOOR_ITEMS.takeLast(1)))
        assertEquals("Faltou item no pedido (Helena Prado): 2x X-Bacon Artesanal, 1x Porção Batata Rústica.",
            missingMessage(check.copy(reference = " "), DOOR_ITEMS.take(2)))
        val long = List(60) { OrderItem(1, "Item com um nome bem comprido número $it") }
        assertTrue(missingMessage(check, long).length <= MAX_CHAT_LENGTH)
    }

    private suspend fun onTheStreet(fake: FakeWork, work: WorkController, withItems: Boolean = true) {
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(stops = route.stops.map { it.copy(arrivalKnown = true, items = if (withItems) DOOR_ITEMS else emptyList()) })
        })
        work.refresh()
    }

    @Test fun theListOpensOnceWhenTheCourierArrivesAndConferiClosesIt() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        onTheStreet(fake, work); advanceUntilIdle()
        assertNull("on the way, nothing opens", work.state.value.itemsCheck)

        val route = work.state.value.home!!.route!!
        work.markArrived(route, route.next!!); advanceUntilIdle()
        val check = work.state.value.itemsCheck
        assertNotNull("at the door the items open", check)
        assertEquals("d-1", check!!.deliveryId)
        assertEquals("1048", check.reference)
        assertEquals(DOOR_ITEMS, check.items)

        work.closeItems()
        assertNull(work.state.value.itemsCheck)
        // The next polls do not open it again; "Ver itens do pedido" does.
        work.refresh(); advanceUntilIdle()
        assertNull(work.state.value.itemsCheck)
        work.showItems(work.state.value.home!!.route!!.next!!)
        assertEquals("d-1", work.state.value.itemsCheck?.deliveryId)
        assertTrue("nothing went to the store", fake.calls.none { it.startsWith("send_shift_message") })
    }

    @Test fun theGpsArrivalOpensItTooAndItClosesWhenTheStopIsDone() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        onTheStreet(fake, work); advanceUntilIdle()
        // The server saw the phone near the house: arrivedAt comes in the next poll.
        fake.markArrived("route-1", "d-1")
        work.refresh(); advanceUntilIdle()
        assertEquals("d-1", work.state.value.itemsCheck?.deliveryId)

        // The store marked it delivered from the panel: the list for a finished stop goes away.
        fake.completeDelivery("req-x", "route-1", "d-1", null, false)
        work.refresh(); advanceUntilIdle()
        assertNull(work.state.value.itemsCheck)
    }

    private suspend fun atTheDoor(fake: FakeWork, work: WorkController, scope: kotlinx.coroutines.test.TestScope) {
        onTheStreet(fake, work); scope.advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        work.markArrived(route, route.next!!); scope.advanceUntilIdle()
    }

    @Test fun faltouItemOpensAnOccurrenceForTheStoreAndHeGoesOn() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        atTheDoor(fake, work, this)

        work.reportMissing(listOf(DOOR_ITEMS[2])); advanceUntilIdle()
        assertTrue(fake.calls.contains("report_missing_items:d-1:1x Guaraná Antarctica 2L"))
        assertEquals(listOf("d-1" to listOf(DOOR_ITEMS[2])), fake.missingReports)
        assertNull("the list closes and the swipe to deliver is next", work.state.value.itemsCheck)
        assertEquals("Loja avisada: faltou 1x Guaraná Antarctica 2L. Entregue o resto e siga a rota.", work.state.value.notice)
        assertTrue("the delivery is not decided for him", fake.calls.none { it.startsWith("complete") })
        assertTrue("the occurrence is enough: no chat message", fake.calls.none { it.startsWith("send_shift_message") })
    }

    @Test fun withoutInternetTheStoreStillHearsItInTheConversation() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        atTheDoor(fake, work, this)
        fake.missingServerDown = true

        work.reportMissing(listOf(DOOR_ITEMS[2])); advanceUntilIdle()
        assertTrue(fake.calls.contains("send_shift_message:Faltou item no pedido #1048 (Helena Prado): 1x Guaraná Antarctica 2L."))
        assertEquals("Loja avisada na conversa: faltou 1x Guaraná Antarctica 2L. Entregue o resto e siga a rota.", work.state.value.notice)
    }

    @Test fun aReportTheStoreAlreadyResolvedSaysSo() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        atTheDoor(fake, work, this)
        fake.missingClosed = true

        work.reportMissing(listOf(DOOR_ITEMS[2])); advanceUntilIdle()
        assertEquals("A loja já resolveu o que faltou neste pedido. Se precisar, fale com ela na conversa.", work.state.value.message)
        assertNull(work.state.value.notice)
        assertTrue(fake.calls.none { it.startsWith("send_shift_message") })
    }

    @Test fun aLookOnTheWayStillOpensTheListAtTheDoor() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        onTheStreet(fake, work); advanceUntilIdle()
        // Phone test: "Ver itens do pedido" before arriving hid the list at the door.
        work.showItems(work.state.value.home!!.route!!.next!!)
        work.closeItems()
        val route = work.state.value.home!!.route!!
        work.markArrived(route, route.next!!); advanceUntilIdle()
        assertEquals("at the door it opens anyway", "d-1", work.state.value.itemsCheck?.deliveryId)
        assertTrue("\"Conferi\" on the way does not count", "d-1" !in work.state.value.itemsChecked)
    }

    @Test fun deliveringWithoutCheckingOpensTheListFirst() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        atTheDoor(fake, work, this)
        work.hideItems()
        val route = work.state.value.home!!.route!!
        work.completeDelivery(route, route.next!!); advanceUntilIdle()
        assertTrue("not delivered yet", fake.calls.none { it.startsWith("complete_delivery") })
        assertEquals("the list again", "d-1", work.state.value.itemsCheck?.deliveryId)

        work.closeItems()
        work.completeDelivery(route, work.state.value.home!!.route!!.next!!); advanceUntilIdle()
        assertTrue(fake.calls.contains("complete_delivery:d-1"))
    }

    @Test fun theIfoodCodeWaitsForTheCheckToo() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        onTheStreet(fake, work)
        fake.home = fake.home.copy(route = fake.home.route!!.let { r -> r.copy(stops = r.stops.map { it.copy(codeRequired = true) }) })
        work.refresh(); advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        work.markArrived(route, route.next!!); advanceUntilIdle()
        work.hideItems()

        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        assertNull("no code card before the check", work.state.value.codePrompt)
        assertEquals("d-1", work.state.value.itemsCheck?.deliveryId)

        work.closeItems()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        assertEquals("d-1", work.state.value.codePrompt?.deliveryId)
    }

    @Test fun faltouItemCountsAsChecked() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        atTheDoor(fake, work, this)
        work.reportMissing(listOf(DOOR_ITEMS[2])); advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        work.completeDelivery(route, route.next!!); advanceUntilIdle()
        assertTrue(fake.calls.contains("complete_delivery:d-1"))
    }

    @Test fun anOrderWithoutItemsOpensNothing() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        onTheStreet(fake, work, withItems = false); advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        work.markArrived(route, route.next!!); advanceUntilIdle()
        assertTrue(fake.calls.contains("mark_arrived_at_customer:d-1"))
        assertNull(work.state.value.itemsCheck)
        work.showItems(work.state.value.home!!.route!!.next!!)
        assertNull(work.state.value.itemsCheck)
    }
}

/** The list over the stop, on a small phone and on the courier's phone in light and dark. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w360dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OrderItemsAtDoorScreenTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    @After fun cleanup() { scope.cancel() }

    private fun showStop(withItems: Boolean = true): FakeWork {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        org.robolectric.Shadows.shadowOf(context)
            .grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.POST_NOTIFICATIONS)
        val fake = FakeWork()
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1", stops = route.stops.mapIndexed { index, stop ->
                (if (index == 0) stop.copy(status = "NEXT", payment = StopPayment("PAID", null, null)) else stop.copy(status = "ON_ROUTE"))
                    .copy(arrivalKnown = true, items = if (withItems) DOOR_ITEMS else emptyList())
            })
        })
        val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
        val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
        return fake
    }

    private fun count(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().size
    private fun dialogOpen() = compose.onAllNodes(hasTestTag("order-items")).fetchSemanticsNodes().isNotEmpty()

    private fun arrive() {
        compose.onNodeWithText("Deslize ao chegar no cliente").performScrollTo()
            .performTouchInput { swipeRight(startX = left + 32f, endX = left + (width - 1) * 0.9f, durationMillis = 400) }
        compose.waitForIdle()
    }

    @Test fun theSwipeToArriveOpensTheListAndConferiGoesToTheDeliverySwipe() {
        val fake = showStop()
        compose.onNodeWithText("Ver itens do pedido · 4 itens").performScrollTo().assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        assertTrue("not before the door", !dialogOpen())
        arrive()
        assertTrue(fake.calls.contains("mark_arrived_at_customer:d-1"))
        compose.onNodeWithText("Confira com o cliente").assertIsDisplayed()
        compose.onNodeWithText("#1048 · Helena Prado · 4 itens").assertIsDisplayed()
        compose.onNodeWithText("Guaraná Antarctica 2L").assertIsDisplayed()
        compose.onNodeWithText("Obs.: Sem picles em um dos lanches.").assertIsDisplayed()
        compose.onNodeWithText("Conferi com o cliente").assertIsDisplayed().assertHeightIsAtLeast(56.dp)
        captureEvidence(compose, "work-18-items-at-door-360x640")
        compose.onNodeWithText("Conferi com o cliente").performClick()
        compose.waitForIdle()
        assertTrue(!dialogOpen())
        compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
        // "Ver itens do pedido" opens it again.
        compose.onNodeWithText("Ver itens do pedido · 4 itens").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Confira com o cliente").assertIsDisplayed()
    }

    @Test fun faltouItemPicksWhatIsMissingAndTellsTheStore() {
        val fake = showStop()
        arrive()
        compose.onNodeWithText("Faltou item").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("O que faltou?").assertIsDisplayed()
        compose.onNodeWithText("Toque no que faltou").assertIsNotEnabled()
        compose.onNodeWithText("Guaraná Antarctica 2L").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Avisar a loja").assertIsEnabled()
        captureEvidence(compose, "work-19-items-missing-360x640")
        compose.onNodeWithText("Avisar a loja").performClick()
        compose.waitForIdle()
        compose.waitUntil(5_000) { fake.missingReports.isNotEmpty() }
        assertTrue(fake.calls.contains("report_missing_items:d-1:1x Guaraná Antarctica 2L"))
        assertTrue(!dialogOpen())
        compose.waitUntil(5_000) { count("Loja avisada: faltou 1x Guaraná Antarctica 2L. Entregue o resto e siga a rota.") == 1 }
        compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
        captureEvidence(compose, "work-22-items-store-told-360x640")
    }

    @Test fun withoutItemsThereIsNoButtonAndNothingOpens() {
        showStop(withItems = false)
        assertEquals(0, compose.onAllNodes(hasText("Ver itens do pedido", substring = true)).fetchSemanticsNodes().size)
        arrive()
        assertTrue(!dialogOpen())
        compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
    }

    @Test @Config(qualifiers = "pt-rBR-w412dp-h915dp-xxhdpi")
    fun darkPhoneCapture() = phoneCapture(ThemeMode.Dark, "dark")

    @Test @Config(qualifiers = "pt-rBR-w412dp-h915dp-xxhdpi")
    fun lightPhoneCapture() = phoneCapture(ThemeMode.Light, "light")

    private fun phoneCapture(mode: ThemeMode, name: String) {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        ThemePreference.set(context, mode)
        try {
            showStop()
            arrive()
            compose.onNodeWithText("Confira com o cliente").assertIsDisplayed()
            captureEvidence(compose, "work-20-items-$name-412")
            compose.onNodeWithText("Faltou item").performClick()
            compose.onNodeWithText("Guaraná Antarctica 2L").performClick()
            compose.waitForIdle()
            captureEvidence(compose, "work-21-items-missing-$name-412")
        } finally {
            ThemePreference.set(context, ThemeMode.System)
        }
    }
}
