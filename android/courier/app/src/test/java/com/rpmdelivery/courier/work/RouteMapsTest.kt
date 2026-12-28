package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The route's still map: one image per route, kept on the phone, with the pins drawn by the app. */
@OptIn(ExperimentalCoroutinesApi::class)
class RouteMapsTest {
    @get:Rule val folder = TemporaryFolder()
    private val fake = FakeWork()
    private val files = MemoryMapFiles()
    // What the server answers for these three places (tests/unit/route-map.test.ts follows the same projection).
    private val frame = MapFrame(-46.8389, -23.0058, 14.0)

    private fun stop(id: String, status: String, latitude: Double?, longitude: Double?) =
        Stop(id, 1, status, false, "Cliente", "Rua A, 1", null, null, null, null, latitude, longitude, null, 0, null)
    private val route = CourierRoute("route-1", "ON_ROUTE", 1, "a", true, StoreContact("Loja", null, null, -23.0058, -46.8389),
        listOf(stop("a", "NEXT", -23.0112, -46.8291), stop("b", "ON_ROUTE", -22.9987, -46.8478), stop("c", "ON_ROUTE", null, null)))
    private fun answer() { fake.mapImage = { width, height, _ -> RouteMap(width, height, frame.copy(zoom = 13.0), byteArrayOf(1, 10, 3)) } }
    private suspend fun RouteMaps.strip(route: CourierRoute = this@RouteMapsTest.route, dark: Boolean = false) = load(route, dark, 358, 300)
    private fun RouteMaps.shown(dark: Boolean = false) = status.value[name("route-1", dark)]

    @Test fun aPinFallsWhereMapboxDrawsThePlace() {
        val center = frame.offset(MapPoint(null, -46.8389, -23.0058))
        assertEquals(0f, center.x, 0.01f); assertEquals(0f, center.y, 0.01f)
        // At zoom 14 the world is 512 × 2^14 dp wide: 0.01° of longitude is 233 dp; south is down.
        val east = frame.offset(MapPoint("x", -46.8289, -23.0058))
        assertEquals(233.02f, east.x, 0.05f); assertEquals(0f, east.y, 0.01f)
        val south = frame.offset(MapPoint("x", -46.8389, -23.0158))
        assertEquals(253.17f, south.y, 0.1f)
        assertEquals(frame, MapFrame.parse("-46.8389,-23.0058,14"))
        assertNull(MapFrame.parse(null)); assertNull(MapFrame.parse("1,2")); assertNull(MapFrame.parse("a,b,c"))
    }

    @Test fun onlyPlacesWithAPinAndStillOnTheRouteAreDrawn() {
        assertEquals(listOf(null, "a", "b"), route.mapPoints().map { it.deliveryId })
        val cancelled = route.copy(stops = route.stops.map { if (it.deliveryId == "b") it.copy(status = "CANCELLED") else it })
        assertEquals(listOf(null, "a"), cancelled.mapPoints().map { it.deliveryId })
    }

    @Test fun oneImageServesTheWholeRoute() = runTest {
        answer()
        val maps = RouteMaps(fake, files)
        maps.strip()
        // Delivered, another one next, back to the store: the same image, only the pins change.
        maps.strip(route.copy(nextDeliveryId = "b", stops = route.stops.map { if (it.deliveryId == "a") it.copy(status = "DELIVERED") else it }))
        maps.strip(route.copy(status = "RETURNING", nextDeliveryId = null))
        assertEquals(listOf("route"), fake.mapCalls)
        assertTrue(maps.shown() is MapStatus.Ready)
        // The app closed and opened again: from the phone.
        val again = RouteMaps(fake, files)
        again.strip()
        assertEquals(1, fake.mapCalls.size)
        assertArrayEquals(byteArrayOf(1, 10, 3), (again.shown() as MapStatus.Ready).map.image)
    }

    @Test fun aStopOutsideTheImageOrTheOtherThemeBringsANewOne() = runTest {
        answer()
        val maps = RouteMaps(fake, files)
        maps.strip()
        val farther = route.copy(stops = route.stops + stop("d", "ON_ROUTE", -23.05, -46.80))
        maps.strip(farther)
        assertEquals(2, fake.mapCalls.size)
        // The server's answer for these points stands, even if the app would have cut it otherwise.
        maps.strip(farther)
        assertEquals(2, fake.mapCalls.size)
        maps.strip(farther, dark = true)
        assertEquals(3, fake.mapCalls.size)
    }

    @Test fun withoutAnImageItTriesThreeTimesFartherApartAndGivesUp() = runTest {
        val maps = RouteMaps(fake, files)
        val asking = launch { maps.strip() }
        advanceUntilIdle()
        assertTrue(asking.isCompleted)
        assertEquals(3, fake.mapCalls.size)
        assertEquals("1 min, then 2 min", 180_000L, currentTime)
        assertEquals(MapStatus.Missing, maps.shown())
        maps.strip()
        assertEquals(3, fake.mapCalls.size)
        assertTrue(files.saved.isEmpty())
    }

    @Test fun noPlaceToShowNeverAsks() = runTest {
        answer()
        val maps = RouteMaps(fake, files)
        maps.strip(route.copy(stops = route.stops.filter { it.deliveryId == "c" }))
        assertEquals(MapStatus.Missing, maps.shown())
        assertTrue(fake.mapCalls.isEmpty())
    }

    @Test fun theLargeMapOpensOnTheWholeRoute() {
        val points = route.mapPoints()
        for ((width, height) in listOf(360f to 380f, 390f to 560f, 412f to 640f)) {
            val whole = MapFrame.around(points, width, height)
            points.map(whole::offset).forEach {
                assertTrue("$it in $width x $height", it.x >= 44 - width / 2 - 1 && it.x <= width / 2 - 44 + 1)
                assertTrue("$it in $width x $height", it.y >= 116 - height / 2 - 1 && it.y <= height / 2 - 40 + 1)
            }
        }
        // One place only, or all in the same building: its street, not a wall. No room at all: still a map.
        assertEquals(16.0, MapFrame.around(points.take(1), 390f, 560f).zoom, 0.0)
        assertEquals(16.0, MapFrame.around(points.take(1) + points.take(1), 390f, 560f).zoom, 0.0)
        assertTrue(MapFrame.around(points, 60f, 100f).zoom in 0.0..16.0)
    }

    @Test fun theLargeMapAsksOnceAndInsistsWithoutSignal() = runTest {
        val maps = RouteMaps(fake, files)
        fake.liveAccess = null
        var failed = 0
        var came: LiveMapAccess? = null
        val opening = launch { came = maps.access("route-1") { failed++ } }
        advanceTimeBy(16_000)
        assertEquals("5 s, then 10 s", 3, failed)
        assertNull(came)
        fake.liveAccess = LiveMapAccess("pk.test", "dark", "light")
        advanceUntilIdle()
        assertTrue(opening.isCompleted)
        assertEquals("dark", came?.style(true))
        // Opened again on the same route: nothing is asked. On another route, or signed out, it is.
        maps.access("route-1")
        assertEquals(4, fake.mapCalls.size)
        maps.keepOnly("route-2")
        maps.access("route-2")
        assertEquals(5, fake.mapCalls.size)
        // The map closed: it stops asking.
        fake.liveAccess = null
        maps.keepOnly(null)
        val closed = launch { maps.access("route-2") }
        advanceTimeBy(1_000)
        closed.cancel(); advanceUntilIdle()
        assertEquals(6, fake.mapCalls.size)
    }

    @Test fun theImagesLeaveThePhoneWithTheRoute() = runTest {
        answer()
        val disk = DiskMapFiles(folder.root.resolve("route-maps"))
        fun saved() = folder.root.resolve("route-maps").listFiles().orEmpty().map { it.name }
        val maps = RouteMaps(fake, disk)
        maps.strip()
        assertEquals(listOf("route-1_strip_light"), saved())
        maps.keepOnly("route-1")
        assertTrue(maps.shown() is MapStatus.Ready)
        assertEquals(1, saved().size)
        maps.keepOnly(null)
        assertNull(maps.shown())
        assertTrue(saved().isEmpty())
    }

    @Test fun theDayOnScreenCleansTheOldRoute() = runTest {
        answer()
        files.write("route-0_strip_light", byteArrayOf(1))
        val work = WorkController(fake, this, onExpired = {}, mapFiles = files)
        fake.requestShift("r-1"); fake.approve(); fake.assign()
        work.refresh(); advanceUntilIdle()
        assertTrue(files.saved.isEmpty())
        work.maps.load(work.state.value.home!!.route!!, false, 358, 300)
        assertEquals(1, files.saved.size)
        fake.home = fake.home.copy(route = null)
        work.refresh(); advanceUntilIdle()
        assertTrue(files.saved.isEmpty())
    }

    @Test fun aSavedImageThatIsNotOneIsIgnored() {
        val map = RouteMap(358, 164, frame, byteArrayOf(5, 10, 44, 6))
        val read = RouteMap.decode(map.encode())!!
        assertEquals(listOf(358, 164, frame), listOf(read.width, read.height, read.frame))
        assertArrayEquals(map.image, read.image)
        assertNull(RouteMap.decode(byteArrayOf()))
        assertNull(RouteMap.decode("oi\n123".toByteArray()))
        assertFalse(map.shows(route.mapPoints(), 700, 164))
    }
}
