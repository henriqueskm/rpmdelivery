package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.*
import org.junit.Test

/**
 * The store's delivery code outside iFood: the last 4 digits of the customer's phone, which the app never
 * has. Same card as iFood's; the database checks the digits and completes the delivery.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoreDeliveryCodeTest {
    private val fake = FakeWork()
    private val here = GpsPoint(-23.0058, -46.8389, 8.0, "2026-12-01T12:00:00Z")

    private suspend fun kotlinx.coroutines.test.TestScope.atStoreCodeStop(): WorkController {
        val work = WorkController(fake, this, onExpired = {})
        fake.requestShift("r-1"); fake.approve(); fake.assign(); fake.release()
        fake.startRoute("route-1", 2)
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(stops = route.stops.map { if (it.deliveryId == "d-1") it.copy(codeRequired = true, storeCode = true) else it })
        })
        fake.storeCodes["d-1"] = "1234"
        work.refresh(); advanceUntilIdle()
        return work
    }

    @Test fun theRouteSaysWhoseCodeEachStopAsksFor() {
        val route = Json.parseToJsonElement("""{"routeId":"r","status":"ON_ROUTE","version":1,"nextDeliveryId":"a",
            "stops":[{"deliveryId":"a","status":"NEXT","codeRequired":true,"codeKind":"STORE"},
            {"deliveryId":"b","status":"ON_ROUTE","codeRequired":true,"codeKind":"IFOOD"},
            {"deliveryId":"c","status":"ON_ROUTE","codeRequired":true},
            {"deliveryId":"d","status":"ON_ROUTE","codeRequired":false,"codeKind":null}]}""") as JsonObject
        val stops = parseRoute(route).stops
        assertEquals(listOf(true, true, true, false), stops.map { it.codeRequired })
        assertEquals("an older server's code is iFood's", listOf(true, false, false, false), stops.map { it.storeCode })
    }

    @Test fun theCardAsksForThePhoneDigitsAndTheDatabaseChecksThem() = runTest {
        val work = atStoreCodeStop()
        val stop = work.state.value.home!!.route!!.next!!
        assertTrue(stop.storeCode)
        work.openDeliveryCode(stop)
        assertTrue("the card says it is the phone's digits", work.state.value.codePrompt!!.storeCode)

        work.submitDeliveryCode("0000", here); advanceUntilIdle()
        val wrong = work.state.value.codePrompt!!
        assertEquals("Código não confere. Peça de novo ao cliente.", wrong.error)
        assertEquals("the digits are erased", 1, wrong.cleared)
        assertEquals("nothing delivered", "d-1", work.state.value.home!!.route!!.nextDeliveryId)

        work.submitDeliveryCode("1234", here); advanceUntilIdle()
        assertNull("the card closes", work.state.value.codePrompt)
        assertEquals("Entrega concluída.", work.state.value.notice)
        assertEquals("d-2", work.state.value.home!!.route!!.nextDeliveryId)
        assertEquals("retries reuse the same request id", fake.requestIds[0], fake.requestIds[1])
        assertEquals(here, fake.positions.last())
        assertTrue("never iFood's function", fake.calls.none { it.startsWith("ifood_delivery_code") })
        assertTrue(fake.calls.contains("complete_delivery_with_code:route-1:d-1"))
    }

    @Test fun withoutSignalTheDigitsStayAndNothingWaitsOnThePhone() = runTest {
        val work = atStoreCodeStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        fake.noSignal = true
        work.submitDeliveryCode("1234"); advanceUntilIdle()
        val prompt = work.state.value.codePrompt!!
        assertNotNull(prompt.error)
        assertEquals("the digits are kept", 0, prompt.cleared)
        assertEquals("not queued as a delivery without internet", 0, work.state.value.pendingDeliveries)
        fake.noSignal = false
        work.submitDeliveryCode("1234"); advanceUntilIdle()
        assertNull(work.state.value.codePrompt)
        assertEquals("DELIVERED", work.state.value.home!!.route!!.stops.first { it.deliveryId == "d-1" }.status)
    }

    @Test fun tooManyWrongCodesCloseTheCardAndSayWhy() = runTest {
        val work = atStoreCodeStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        fake.storeCodeWrong = 10
        work.submitDeliveryCode("1234"); advanceUntilIdle()
        assertNull(work.state.value.codePrompt)
        assertEquals(WorkCopy.forCode("RPM_DELIVERY_CODE_LOCKED"), work.state.value.message)
    }

    @Test fun whenTheStoreTurnsItOffTheCardClosesAndSaysToSwipe() = runTest {
        val work = atStoreCodeStop()
        work.openDeliveryCode(work.state.value.home!!.route!!.next!!)
        fake.storeCodes.clear()
        work.submitDeliveryCode("1234"); advanceUntilIdle()
        assertNull(work.state.value.codePrompt)
        assertEquals(WorkCopy.forCode("RPM_DELIVERY_CODE_NOT_REQUIRED"), work.state.value.message)
    }
}
