package com.rpmdelivery.courier.work

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.Density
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** "Cheguei no cliente": the courier tells the customer (and iFood) they are at the door when the GPS did not. */
@OptIn(ExperimentalCoroutinesApi::class)
class ArrivedAtCustomerTest {
    @Test fun theRouteSaysWhetherTheCourierArrivedAndWhetherTheServerKnowsIt() {
        val route = Json.parseToJsonElement("""{"routeId":"r","status":"ON_ROUTE","version":1,"nextDeliveryId":"a",
            "stops":[{"deliveryId":"a","status":"NEXT","arrivedAt":"2026-12-04T18:00:00Z"},
            {"deliveryId":"b","status":"ON_ROUTE","arrivedAt":null},{"deliveryId":"c","status":"ON_ROUTE"}]}""") as JsonObject
        val stops = parseRoute(route).stops
        assertEquals(listOf("2026-12-04T18:00:00Z", null, null), stops.map { it.arrivedAt })
        // An older server sends no arrivedAt: no "Cheguei" to press.
        assertEquals(listOf(true, true, false), stops.map { it.arrivalKnown })
    }

    @Test fun chegueiMarksTheNextStopOnceAndSendsTheNotice() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(stops = route.stops.map { it.copy(arrivalKnown = true) })
        })
        work.refresh(); advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        val stop = route.next!!
        assertNull(stop.arrivedAt)

        work.markArrived(route, stop); advanceUntilIdle()
        assertTrue(fake.calls.contains("mark_arrived_at_customer:d-1"))
        assertNull("the line over the swipe says it, no banner", work.state.value.notice)
        assertTrue("the customer's browser hears it now", fake.notified > 0)
        val arrived = work.state.value.home!!.route!!.next!!
        assertEquals("2026-11-14T15:20:00Z", arrived.arrivedAt)

        // Already arrived, or an older server: nothing to send.
        val before = fake.calls.size
        work.markArrived(route, arrived); advanceUntilIdle()
        work.markArrived(route, arrived.copy(arrivedAt = null, arrivalKnown = false)); advanceUntilIdle()
        assertEquals(before, fake.calls.size)
    }

    @Test fun aStopThatIsNoLongerNextSaysWhy() = runTest {
        val fake = FakeWork()
        val work = WorkController(fake, this, onExpired = {})
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
        work.refresh(); advanceUntilIdle()
        val route = work.state.value.home!!.route!!
        val later = route.stops.first { it.deliveryId == "d-2" }.copy(arrivalKnown = true)
        work.markArrived(route, later); advanceUntilIdle()
        assertTrue(fake.calls.contains("mark_arrived_at_customer:d-2"))
        assertFalse(work.state.value.message.isNullOrBlank())
    }
}

/** The button on a small phone with the Android font made bigger. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w360dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ArrivedAtCustomerScreenTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    @After fun cleanup() { scope.cancel() }

    private fun showStop(arrivalKnown: Boolean): FakeWork {
        org.robolectric.Shadows.shadowOf(androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>())
            .grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.POST_NOTIFICATIONS)
        val fake = FakeWork()
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1", stops = route.stops.mapIndexed { index, stop ->
                (if (index == 0) stop.copy(status = "NEXT") else stop.copy(status = "ON_ROUTE")).copy(arrivalKnown = arrivalKnown)
            })
        })
        val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
        val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1.3f)) { CourierTheme { CourierApp(controller, work) } }
        }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
        return fake
    }

    private fun count(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().size

    private fun swipe(label: String) {
        compose.onNodeWithText(label).performScrollTo()
            .performTouchInput { swipeRight(startX = left + 32f, endX = left + (width - 1) * 0.9f, durationMillis = 400) }
        compose.waitForIdle()
    }

    @Test fun theFirstSwipeTellsTheCustomerThenTheSameSpotConfirmsTheDelivery() {
        val fake = showStop(arrivalKnown = true)
        compose.onNodeWithText("Perto da casa, o GPS avisa o cliente sozinho.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Deslize ao chegar no cliente").performScrollTo().assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        assertEquals(0, count("Deslize para confirmar a entrega"))
        compose.onNodeWithText("Não consegui entregar").performScrollTo().assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        captureEvidence(compose, "work-14-arrive-swipe-360x640-font130")
        swipe("Deslize ao chegar no cliente")
        assertTrue(fake.calls.contains("mark_arrived_at_customer:d-1"))
        assertTrue("arriving is not delivering", fake.calls.none { it.startsWith("complete") })
        compose.onNodeWithText("Cliente avisado que você chegou · ", substring = true).performScrollTo().assertIsDisplayed()
        assertEquals(0, count("Deslize ao chegar no cliente"))
        compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
        captureEvidence(compose, "work-15-arrived-deliver-swipe-360x640-font130")
    }

    @Test fun anOlderServerGoesStraightToDelivered() {
        showStop(arrivalKnown = false)
        compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
        assertEquals(0, count("Deslize ao chegar no cliente"))
        assertEquals(0, count("Perto da casa, o GPS avisa o cliente sozinho."))
    }

    /** The courier's phone in dark mode, paid order on time: both steps, for the record. */
    @Test @Config(qualifiers = "pt-rBR-w412dp-h915dp-xxhdpi")
    fun darkPhoneCaptureOfBothSteps() = phoneCapture(ThemeMode.Dark, minutesLeft = 30, name = "dark")

    /** Light mode, 8 minutes left: the deadline turns orange on its text only. */
    @Test @Config(qualifiers = "pt-rBR-w412dp-h915dp-xxhdpi")
    fun lightPhoneCaptureOfBothSteps() = phoneCapture(ThemeMode.Light, minutesLeft = 8, name = "light")

    private fun phoneCapture(mode: ThemeMode, minutesLeft: Long, name: String) {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        ThemePreference.set(context, mode)
        try {
            org.robolectric.Shadows.shadowOf(context)
                .grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.POST_NOTIFICATIONS)
            val fake = FakeWork()
            fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
            fake.assign()
            val deadline = java.time.OffsetDateTime.now().plusMinutes(minutesLeft).plusSeconds(30).toString()
            fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
                route.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1",
                    store = route.store.copy(address = "Rua Comendador Franco, 100, Centro, Itatiba - SP, 13250-000, Brasil"),
                    stops = route.stops.mapIndexed { index, stop ->
                    (if (index == 0) stop.copy(status = "NEXT", customerName = "Carla Mendes", notes = null, attempts = 0,
                        address = "Rua Jovino Antônio Santana 480, Itatiba - São Paulo, 13254-270, Brasil",
                        complement = "casa", neighborhood = "Parque São Francisco", deadlineAt = deadline,
                        payment = StopPayment("PAID", null, null))
                    else stop.copy(status = "ON_ROUTE")).copy(arrivalKnown = true)
                })
            })
            val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
            val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
            compose.setContent { CourierTheme { CourierApp(controller, work) } }
            compose.runOnIdle { controller.restore() }
            compose.waitForIdle()
            compose.onNodeWithText("Deslize ao chegar no cliente").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Rota inteira").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
            captureEvidence(compose, "work-16-stop-$name-412-before")
            swipe("Deslize ao chegar no cliente")
            compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().assertIsDisplayed()
            captureEvidence(compose, "work-17-stop-$name-412-after")
        } finally {
            ThemePreference.set(context, ThemeMode.System)
        }
    }
}
