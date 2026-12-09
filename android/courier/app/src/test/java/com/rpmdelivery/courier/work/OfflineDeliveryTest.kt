package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

/**
 * 1.0.16: "Entregue" swiped with no signal (a garage, a basement) waits on the phone and goes by itself when the
 * internet is back, with the same request id. Before, the swipe failed and the courier had to swipe again later.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OfflineDeliveryTest {
    private val fake = FakeWork()
    private val storage = MemoryPendingStorage()
    private val outbox = DeliveryOutbox(storage)
    private val atTheDoor = GpsPoint(-23.5801, -46.6401, 10.0, "2026-11-14T15:00:00Z")

    private suspend fun onTheStreet() {
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
    }

    @Test fun deliveredWithNoSignalWaitsOnThePhoneAndGoesWhenTheSignalComesBack() = runTest {
        onTheStreet()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()

        fake.noSignal = true
        var route = work.state.value.home!!.route!!
        work.completeDelivery(route, route.next!!, atTheDoor); advanceUntilIdle()
        var state = work.state.value
        assertEquals(PENDING_SAVED, state.notice)
        assertNull("no refusal: the courier goes on", state.message)
        assertEquals(1, state.pendingDeliveries)
        assertEquals("the stop shows delivered", "DELIVERED", state.home!!.route!!.stops.first { it.deliveryId == "d-1" }.status)
        assertEquals("the next customer is in front", "d-2", state.home!!.route!!.nextDeliveryId)
        assertEquals("the server has nothing yet", "NEXT", fake.home.route!!.stops.first { it.deliveryId == "d-1" }.status)

        // Still no signal at the next door: the route turns to the way back on the phone.
        route = state.home!!.route!!
        work.completeDelivery(route, route.next!!); advanceUntilIdle()
        state = work.state.value
        assertEquals(2, state.pendingDeliveries)
        assertEquals("RETURNING", state.home!!.route!!.status)
        assertEquals(pendingText(2), "2 entregas guardadas no celular. Elas vão sozinhas quando o sinal voltar.")
        // Each read also tried them again (no signal): always with the id of its swipe.
        val swipeIds = fake.requestIds.distinct()
        assertEquals(2, swipeIds.size)

        // The signal is back: both go in order, with the ids of the swipes, and the position of the door.
        fake.noSignal = false
        work.refresh(); advanceUntilIdle()
        state = work.state.value
        assertEquals(0, state.pendingDeliveries)
        assertEquals(PENDING_SENT, state.notice)
        assertEquals("RETURNING", fake.home.route!!.status)
        assertEquals(listOf("complete_delivery:d-1", "complete_delivery:d-2"),
            fake.calls.filter { it.startsWith("complete_delivery") }.distinct())
        assertEquals("the same request ids, never a second delivery", swipeIds, fake.requestIds.takeLast(2))
        assertEquals(swipeIds, fake.requestIds.distinct())
        assertEquals(atTheDoor, fake.positions[fake.positions.size - 2])
        assertTrue("the next customers are told", fake.notified > 0)
        assertNull(storage.read())
    }

    @Test fun aDeliveryTheStoreCancelledMeanwhileIsDroppedAndSaid() = runTest {
        onTheStreet()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        fake.noSignal = true
        val route = work.state.value.home!!.route!!
        work.completeDelivery(route, route.next!!); advanceUntilIdle()

        fake.noSignal = false
        fake.cancelledByStore += "d-1"
        work.refresh(); advanceUntilIdle()
        val state = work.state.value
        assertEquals(0, state.pendingDeliveries)
        assertTrue(state.message!!.startsWith("A entrega de Helena Prado não foi registrada:"))
        assertEquals("the screen follows the server again", "NEXT", state.home!!.route!!.stops.first { it.deliveryId == "d-1" }.status)
    }

    @Test fun farFromTheAddressTheCourierStillDecidesWithNoSignal() = runTest {
        onTheStreet()
        val work = WorkController(fake, this, onExpired = {}, outbox = outbox)
        work.refresh(); advanceUntilIdle()
        fake.noSignal = true
        val route = work.state.value.home!!.route!!
        val farAway = GpsPoint(-23.55, -46.63, 10.0, "2026-11-14T15:00:00Z")
        work.completeDelivery(route, route.next!!, farAway); advanceUntilIdle()
        assertNotNull("asked like the server would", work.state.value.farPrompt)
        assertTrue("nothing waits until the courier confirms", outbox.pending.value.isEmpty())

        work.confirmFarDelivery(); advanceUntilIdle()
        assertTrue(outbox.pending.value.single().confirmFar)
        assertEquals(1, work.state.value.pendingDeliveries)
    }

    @Test fun whatWaitsSurvivesTheAppBeingClosed() = runTest {
        outbox.add(PendingDelivery("req-1", "route-1", "d-1", "Helena Prado", atTheDoor, confirmFar = false))
        outbox.add(PendingDelivery("req-2", "route-1", "d-1", "Helena Prado", null, confirmFar = false))
        val reopened = DeliveryOutbox(storage)
        assertEquals("a second swipe of the same stop keeps the first", 1, reopened.pending.value.size)
        assertEquals(outbox.pending.value, reopened.pending.value)
        assertTrue("an unreadable copy never stops the app", DeliveryOutbox(MemoryPendingStorage("{oops")).pending.value.isEmpty())
    }

    @Test fun anOccurrenceWaitingForTheStoreKeepsTheRouteOnTheStreet() = runTest {
        onTheStreet()
        val route = fake.home.route!!
        val waitingStore = route.copy(stops = route.stops.map { if (it.deliveryId == "d-2") it.copy(status = "ATTEMPT_FAILED") else it })
        val shown = withPending(fake.home.copy(route = waitingStore),
            listOf(PendingDelivery("req-1", "route-1", "d-1", "Helena Prado", null, false))).route!!
        assertEquals("ON_ROUTE", shown.status)
        assertNull(shown.nextDeliveryId)
        assertEquals("another route's delivery changes nothing", fake.home,
            withPending(fake.home, listOf(PendingDelivery("req-9", "route-9", "d-1", "X", null, false))))
    }
}
