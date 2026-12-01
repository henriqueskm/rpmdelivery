package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.*
import org.junit.Test

/** iFood's delivery code: the card stays open on a wrong code, keeps the digits without an answer, and delivers on a match. */
@OptIn(ExperimentalCoroutinesApi::class)
class DeliveryCodeTest {
    private val fake = FakeWork()
    private val here = GpsPoint(-23.0058, -46.8389, 8.0, "2026-12-01T12:00:00Z")

    private suspend fun kotlinx.coroutines.test.TestScope.atIfoodStop(): WorkController {
        val work = WorkController(fake, this, onExpired = {})
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(stops = route.stops.map { if (it.deliveryId == "d-1") it.copy(codeRequired = true) else it })
        })
        fake.deliveryCodes["d-1"] = "4821"
        work.refresh(); advanceUntilIdle()
        return work
    }

    @Test fun theRouteSaysWhichStopAsksForTheCode() {
        val route = Json.parseToJsonElement("""{"routeId":"r","status":"ON_ROUTE","version":1,"nextDeliveryId":"a",
            "stops":[{"deliveryId":"a","status":"NEXT","codeRequired":true},{"deliveryId":"b","status":"ON_ROUTE","codeRequired":false},
            {"deliveryId":"c","status":"ON_ROUTE"}]}""") as JsonObject
        assertEquals(listOf(true, false, false), parseRoute(route).stops.map { it.codeRequired })
    }

    @Test fun wrongCodeKeepsTheCardOpenAndClearsTheDigitsThenTheRightOneDelivers() = runTest {
        val work = atIfoodStop()
        val stop = work.state.value.home!!.route!!.next!!
        assertTrue(stop.codeRequired)
        work.openDeliveryCode(stop)
        assertEquals("d-1", work.state.value.codePrompt?.deliveryId)

        work.submitDeliveryCode("1111", here); advanceUntilIdle()
        val wrong = work.state.value.codePrompt!!
        assertEquals("Código não confere. Peça de novo ao cliente.", wrong.error)
        assertEquals("the digits are erased", 1, wrong.cleared)
        assertFalse(wrong.sending)
        assertEquals("nothing delivered", "d-1", work.state.value.home!!.route!!.nextDeliveryId)

        work.submitDeliveryCode("4821", here); advanceUntilIdle()
        assertNull("the card closes", work.state.value.codePrompt)
        assertEquals("Entrega concluída.", work.state.value.notice)
        assertEquals("d-2", work.state.value.home!!.route!!.nextDeliveryId)
        assertEquals("retries reuse the same request id", fake.requestIds[0], fake.requestIds[1])
        assertEquals(here, fake.positions.last())
        assertEquals(1, fake.notified)
    }

    @Test fun withoutAnAnswerTheDigitsStayForAnotherTry() = runTest {
        val work = atIfoodStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        fake.ifoodDown = true
        work.submitDeliveryCode("4821"); advanceUntilIdle()
        val prompt = work.state.value.codePrompt!!
        assertEquals(WorkCopy.forCode(IFOOD_UNAVAILABLE), prompt.error)
        assertEquals("the digits are kept", 0, prompt.cleared)
        fake.ifoodDown = false
        work.submitDeliveryCode("4821"); advanceUntilIdle()
        assertNull(work.state.value.codePrompt)
        assertEquals("DELIVERED", work.state.value.home!!.route!!.stops.first { it.deliveryId == "d-1" }.status)
    }

    @Test fun cancelGoesBackWithoutDelivering() = runTest {
        val work = atIfoodStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        work.cancelDeliveryCode()
        assertNull(work.state.value.codePrompt)
        assertFalse(fake.calls.any { it.startsWith("ifood_delivery_code") || it.startsWith("complete_delivery") })
    }

    @Test fun aStopWithoutCodeNeverOpensTheCardAndIncompleteCodesAreNotSent() = runTest {
        val work = atIfoodStop()
        val other = work.state.value.home!!.route!!.stops.first { it.deliveryId == "d-2" }
        work.openDeliveryCode(other)
        assertNull(work.state.value.codePrompt)
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        work.submitDeliveryCode("48"); advanceUntilIdle()
        work.submitDeliveryCode("48a1"); advanceUntilIdle()
        assertTrue(fake.codesTyped.isEmpty())
    }

    @Test fun everyOtherProblemStaysInsideTheCardWithTheDigits() = runTest {
        val work = atIfoodStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        for (code in listOf(IFOOD_REFUSED, IFOOD_NOT_READY, IFOOD_CODE_FAILED)) {
            fake.failOnce("ifood_delivery_code:d-1", WorkProblem.refused(code))
            work.submitDeliveryCode("1234"); advanceUntilIdle()
            val prompt = work.state.value.codePrompt
            assertEquals("$code keeps the card open", WorkCopy.forCode(code), prompt?.error)
            assertEquals("$code keeps the digits", 0, prompt?.cleared)
            assertNull("$code is not shown behind the card", work.state.value.message)
        }
    }

    @Test fun aLockedStopClosesTheCardAndSaysWhy() = runTest {
        val work = atIfoodStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        fake.failOnce("ifood_delivery_code:d-1", WorkProblem.fromServer("RPM_IFOOD_CODE_LOCKED"))
        work.submitDeliveryCode("1234"); advanceUntilIdle()
        assertNull(work.state.value.codePrompt)
        assertEquals(WorkCopy.forCode("RPM_IFOOD_CODE_LOCKED"), work.state.value.message)
    }
}
