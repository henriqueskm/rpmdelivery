package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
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
    private fun answer() { fake.mapImage = { width, height, _, _ -> RouteMap(width, height, frame.copy(zoom = 13.0), byteArrayOf(1, 10, 3)) } }
    private suspend fun RouteMaps.strip(route: CourierRoute = this@RouteMapsTest.route, dark: Boolean = false) = load(route, MapKind.Strip, dark, 358, 300)
    private fun RouteMaps.shown(dark: Boolean = false) = status.value[name("route-1", MapKind.Strip, dark)]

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

    @Test fun aPlaceComesBackFromItsPixels() {
        val place = frame.place(120f, -80f)
        val at = frame.offset(place)
        assertEquals(120f, at.x, 0.01f); assertEquals(-80f, at.y, 0.01f)
    }

    /** What the server answers for a place: that place, at that zoom. */
    private fun answerNear() { fake.mapImage = { width, height, _, near -> near?.let { RouteMap(width, height, it, byteArrayOf(1)) } } }
    private fun look(longitude: Double, zoom: Double, latitude: Double = -23.0058) = MapLook(MapFrame(longitude, latitude, zoom), 400f, 600f)
    private fun RouteMaps.sharp(dark: Boolean = false) = sharper.value[sharperName("route-1", dark)].orEmpty()

    @Test fun anyPlaceLookedAtUpCloseComesSharpOnce() = runTest {
        answerNear()
        val maps = RouteMaps(fake, files)
        repeat(3) { maps.look(route, false, look(-46.8389, 15.0)) }
        // A short slide, or a little closer: the same image, larger than the screen.
        maps.look(route, false, look(-46.8382, 15.0))
        maps.look(route, false, look(-46.8389, 15.4))
        assertEquals(1, fake.mapCalls.size)
        assertEquals(listOf(560, 840), maps.sharp().single().let { listOf(it.width, it.height) })
        // Farther along, or where the first one would blur or be only a patch: another.
        maps.look(route, false, look(-46.8289, 15.0))
        maps.look(route, false, look(-46.8389, 16.0))
        maps.look(route, false, look(-46.8389, 14.0))
        assertEquals(4, fake.mapCalls.size)
        maps.look(route, false, look(-46.8389, 15.0))
        assertEquals(4, fake.mapCalls.size)
        assertTrue(maps.sharp(dark = true).isEmpty())
        maps.keepOnly(null)
        assertTrue(maps.sharp().isEmpty())
    }

    @Test fun theWholeRouteStillSharpIsEnough() = runTest {
        fake.mapImage = { width, height, _, near -> RouteMap(width, height, near ?: frame, byteArrayOf(1)) }
        val maps = RouteMaps(fake, files)
        maps.load(route, MapKind.Full, false, 400, 600)
        maps.look(route, false, look(-46.8389, 14.0))
        assertEquals(listOf("route"), fake.mapCalls)
        maps.look(route, false, look(-46.8389, 15.0))
        assertEquals(listOf("route", "near"), fake.mapCalls)
    }

    @Test fun aScreenLargerThanTheLargestImageIsCovered() = runTest {
        answerNear()
        val maps = RouteMaps(fake, files)
        val wide = MapLook(MapFrame(-46.8389, -23.0058, 15.0), 800f, 700f)
        repeat(2) { maps.look(route, false, wide) }
        assertEquals(1, fake.mapCalls.size)
        assertTrue(maps.sharp().single().sharpAt(wide))
    }

    @Test fun withoutSignalTheLookTriesThreeTimesAndTheRouteHasALimit() = runTest {
        val maps = RouteMaps(fake, files)
        maps.look(route, false, look(-46.8389, 15.0))
        assertEquals(3, fake.mapCalls.size)
        assertEquals(15_000L, currentTime)
        answerNear()
        repeat(60) { maps.look(route, false, look(-46.80 + it * 0.02, 15.0)) }
        assertEquals("only the images that came count", 40, maps.sharp().size)
        assertEquals(43, fake.mapCalls.size)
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
        work.maps.load(work.state.value.home!!.route!!, MapKind.Strip, false, 358, 300)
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
