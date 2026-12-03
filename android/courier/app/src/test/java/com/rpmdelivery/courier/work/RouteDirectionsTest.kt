package com.rpmdelivery.courier.work

import com.rpmdelivery.courier.ui.screens.routeDirections
import org.junit.Assert.*
import org.junit.Test

/** "Ver a rota inteira no Google Maps": the deliveries ahead, in the route's order, by written address. */
class RouteDirectionsTest {
    private fun stop(id: String, sequence: Int, status: String, address: String, bairro: String? = null, retry: Boolean = false) =
        Stop(id, sequence, status, retry, "Cliente", address, null, bairro, null, null, -23.0, -46.8, null, 0)
    private fun route(next: String?, vararg stops: Stop) = CourierRoute("route-1", "ON_ROUTE", 1, next, true,
        StoreContact("Cozinha da Vila", null, null, null, null), stops.toList())

    @Test fun goesThroughTheStopsAheadInTheRouteOrderByTheirWrittenAddress() {
        val link = routeDirections(route("d2",
            stop("d1", 1, "DELIVERED", "Rua A 1"),
            stop("d3", 3, "ON_ROUTE", "Rua C 3, Itatiba"),
            stop("d2", 2, "NEXT", "Rua B 2", "Centro"),
            stop("d4", 4, "ON_ROUTE", "Rua D 4"),
            stop("d5", 5, "CANCELLED", "Rua E 5"),
        ))!!
        assertTrue(link, link.startsWith("https://www.google.com/maps/dir/?api=1&travelmode=driving"))
        // Next first, then by sequence; the last one is the destination; settled stops stay out.
        assertTrue(link, link.contains("&destination=Rua%20D%204&"))
        assertTrue(link, link.endsWith("&waypoints=Rua%20B%202%2C%20Centro%7CRua%20C%203%2C%20Itatiba"))
        assertFalse("no coordinates: they land on the wrong number", link.contains("-23.0"))
        assertFalse(link.contains("Rua%20A") || link.contains("Rua%20E"))
    }

    @Test fun aRetryGoesAfterTheOthersAndOneStopAheadNeedsNoRouteLink() {
        val link = routeDirections(route("d2",
            stop("d1", 1, "ON_ROUTE", "Rua A 1", retry = true),
            stop("d2", 2, "NEXT", "Rua B 2"),
            stop("d3", 3, "ON_ROUTE", "Rua C 3"),
        ))!!
        assertTrue(link, link.contains("&destination=Rua%20A%201&waypoints=Rua%20B%202%7CRua%20C%203"))
        assertNull(routeDirections(route("d2", stop("d1", 1, "DELIVERED", "Rua A 1"), stop("d2", 2, "NEXT", "Rua B 2"))))
    }

    @Test fun theLinkStartsWhereThePhoneIsSoGoogleMapsOpenedColdKeepsEveryStop() {
        val stops = arrayOf(stop("d1", 1, "NEXT", "Rua A 1"), stop("d2", 2, "ON_ROUTE", "Rua B 2"))
        val here = GpsPoint(-23.0051, -46.8392, 8.0, "2026-12-03T12:00:00Z")
        val link = routeDirections(route("d1", *stops), here)!!
        assertTrue(link, link.contains("&travelmode=driving&origin=-23.0051%2C-46.8392&destination=Rua%20B%202&"))
        assertTrue(link, link.endsWith("&waypoints=Rua%20A%201"))
        assertFalse("no GPS reading: Google Maps starts from its own location",
            routeDirections(route("d1", *stops))!!.contains("origin="))
    }

    @Test fun googleMapsTakesTenDeliveriesAtMost() {
        val stops = (1..12).map { stop("d$it", it, if (it == 1) "NEXT" else "ON_ROUTE", "Rua $it") }
        val link = routeDirections(route("d1", *stops.toTypedArray()))!!
        assertTrue(link, link.contains("&destination=Rua%2010&"))
        assertEquals(9, link.substringAfter("&waypoints=").split("%7C").size)
    }
}
