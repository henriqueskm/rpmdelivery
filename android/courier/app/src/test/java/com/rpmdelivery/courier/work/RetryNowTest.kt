package com.rpmdelivery.courier.work

import android.Manifest
import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.theme.CourierTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Three stops; the first one failed and the store let the courier try it again, so it waits after the other two. */
internal suspend fun FakeWork.failedAndAllowed() {
    requestShift("r-1"); approve(); assign(); release()
    home = home.copy(route = home.route!!.let { it.copy(stops = it.stops +
        it.stops[1].copy(deliveryId = "d-3", sequence = 3, customerName = "Joana Lima", address = "Rua do Sol, 12")) })
    startRoute("route-1", 2)
    reportFailure("f-1", "route-1", "d-1", FailureReason.CUSTOMER_NOT_FOUND, "")
    allowRetry("d-1")
}

/** "Ir agora": the courier goes back to a retried delivery before its turn, while still close to it. */
@OptIn(ExperimentalCoroutinesApi::class)
class RetryNowTest {
    private val fake = FakeWork()
    private val outbox = DeliveryOutbox(MemoryPendingStorage())
    private fun WorkController.route() = state.value.home!!.route!!
    private fun CourierRoute.stop(id: String) = stops.first { it.deliveryId == id }
    private fun CourierRoute.offered() = stops.filter { canGoNow(this, it) }.map { it.deliveryId }

    @Test fun theRetryIsPickedAndTheRouteGoesOnWhereItStopped() = runTest {
        fake.failedAndAllowed()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        assertEquals("d-2", work.route().nextDeliveryId)
        assertEquals("only the retry: the others follow the store's order", listOf("d-1"), work.route().offered())
        assertEquals(1, work.route().retries)

        val told = fake.notified
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        assertEquals("d-1", work.route().nextDeliveryId)
        assertEquals("Agora: Helena Prado. Depois, a rota continua de onde parou.", work.state.value.notice)
        assertTrue("the customers hear the change", fake.notified > told)
        assertEquals("a tap by mistake: only the stop that waits can be taken back", listOf("d-2"), work.route().offered())

        work.completeDelivery(work.route(), work.route().next!!); advanceUntilIdle()
        assertEquals("d-2", work.route().nextDeliveryId)
        assertEquals("nothing left to pick", emptyList<String>(), work.route().offered())
    }

    @Test fun aTapByMistakeIsUndone() = runTest {
        fake.failedAndAllowed()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        work.goNow(work.route(), work.route().stop("d-2")); advanceUntilIdle()
        assertEquals("d-2", work.route().nextDeliveryId)
        assertEquals(listOf("d-1"), work.route().offered())
    }

    @Test fun withNoSignalTheRouteStaysAndSaysWhy() = runTest {
        fake.failedAndAllowed()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        fake.noSignal = true
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        assertEquals("d-2", work.route().nextDeliveryId)
        assertEquals(WorkCopy.GO_NOW_OFFLINE, work.state.value.message)
        assertNull(work.state.value.notice)
    }

    @Test fun aDeliveryWaitingOnThePhoneGoesBeforeThePick() = runTest {
        fake.failedAndAllowed()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        fake.noSignal = true
        work.completeDelivery(work.route(), work.route().next!!); advanceUntilIdle()
        assertEquals("d-3", work.route().nextDeliveryId)
        // Still no signal: the server does not know 2 is done, so nothing is asked of it.
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        assertFalse(fake.calls.contains("go_to_retry_now:d-1"))
        assertEquals("d-3", work.route().nextDeliveryId)

        fake.noSignal = false
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        assertEquals("d-1", work.route().nextDeliveryId)
        assertEquals("DELIVERED", work.route().stop("d-2").status)
        assertTrue(fake.calls.lastIndexOf("complete_delivery:d-2") < fake.calls.indexOf("go_to_retry_now:d-1"))
    }

    @Test fun deliveredWithNoSignalAfterThePickTheInterruptedStopIsNext() = runTest {
        fake.failedAndAllowed()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        work.goNow(work.route(), work.route().stop("d-1")); advanceUntilIdle()
        fake.noSignal = true
        work.completeDelivery(work.route(), work.route().next!!); advanceUntilIdle()
        assertEquals("d-2", work.route().nextDeliveryId)
    }

    @Test fun waitingForTheStoreOrOnTheWayBackNothingIsOffered() = runTest {
        fake.failedAndAllowed()
        val route = fake.home.route!!
        assertEquals(emptyList<String>(), route.copy(status = "RETURNING").offered())
        assertEquals(emptyList<String>(), route.copy(stops = route.stops.map {
            if (it.deliveryId == "d-1") it.copy(status = "ATTEMPT_FAILED") else it }).offered())
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
class RetryNowScreenTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val fake = FakeWork()
    @After fun cleanup() { scope.cancel() }

    private fun show(font: Float = 1f) {
        shadowOf(ApplicationProvider.getApplicationContext<Application>())
            .grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.POST_NOTIFICATIONS)
        val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
        val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, font)) { CourierTheme { CourierApp(controller, work) } }
        }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
    }
    private fun current(name: String) = compose.onNode(hasText(name) and hasAnyAncestor(hasTestTag("next-stop")))

    @Test fun thePickInTheListPutsTheStopOnTheCard() {
        kotlinx.coroutines.runBlocking { fake.failedAndAllowed() }
        show()
        current("Igor Nunes").assertIsDisplayed()
        compose.onNodeWithText("1 nova tentativa").assertIsDisplayed()
        compose.onNodeWithText("Entregas da rota").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("Ir agora").assertCountEquals(1)
        compose.onNodeWithContentDescription("Ir agora na entrega de Helena Prado").assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        current("Helena Prado").assertIsDisplayed()
        // The list got out of the way.
        compose.onNodeWithText("Ligar para a loja").assertIsNotDisplayed()
    }

    @Config(qualifiers = "pt-rBR-w320dp-h568dp-mdpi")
    @Test fun theButtonIsReachableAt320WithLargeText() {
        kotlinx.coroutines.runBlocking { fake.failedAndAllowed() }
        show(font = 1.5f)
        compose.onNodeWithText("Entregas da rota").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ir agora na entrega de Helena Prado").performScrollTo().assertIsDisplayed()
            .assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        assertEquals("d-1", fake.home.route!!.nextDeliveryId)
        current("Helena Prado").performScrollTo().assertIsDisplayed()
    }
}
