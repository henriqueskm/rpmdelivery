package com.rpmdelivery.courier.work

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.ui.components.LiveStreets
import com.rpmdelivery.courier.ui.components.LocalLiveStreets
import com.rpmdelivery.courier.ui.components.MapCamera
import com.rpmdelivery.courier.ui.screens.HomeContent
import com.rpmdelivery.courier.ui.screens.WorkActions
import com.rpmdelivery.courier.ui.theme.CourierTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Base64
import kotlin.math.cos
import kotlin.math.pow

/** The map on the route's screen: the still strip, the live full screen with the cards and the pins, and the screen without it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w412dp-h915dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RouteMapScreenTest {
    @get:Rule val compose = createComposeRule()
    private val fake = FakeWork()
    private val opened = mutableListOf<String>()
    // One gray point, stretched: the streets do not matter here.
    private val image = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==")

    private val streets = FakeStreets()
    private val camera get() = streets.camera!!

    /** Mapbox draws only on a real screen: here the camera goes at once where it is asked to, and a tap is a place of it. */
    private class FakeStreets : LiveStreets {
        var camera: MapCamera? = null
        @Composable
        override fun Draw(access: LiveMapAccess, dark: Boolean, camera: MapCamera, onTap: (MapPoint) -> Unit, onStreets: (Boolean) -> Unit, modifier: Modifier) {
            val tapped by rememberUpdatedState(onTap)
            DisposableEffect(camera) { this@FakeStreets.camera = camera; onDispose { this@FakeStreets.camera = null } }
            LaunchedEffect(camera) { onStreets(true); camera.moves.collect { camera.frame = it } }
            Box(modifier.pointerInput(camera) {
                detectTapGestures { at ->
                    val frame = camera.frame
                    val world = 512 * 2.0.pow(frame.zoom)
                    // Close enough to the middle for the latitude to be straight.
                    tapped(MapPoint(null, frame.longitude + (at.x - size.width / 2) * 360 / world,
                        frame.latitude - (at.y - size.height / 2) * 360 / world * cos(Math.toRadians(frame.latitude))))
                }
            })
        }
    }

    private fun stop(id: String, number: Int, status: String, latitude: Double, longitude: Double) =
        Stop(id, number, status, false, "Cliente $number", "Rua $number, $number", null, "Centro", null, null, latitude, longitude, null, 0,
            StopPayment("PAID", null, null), arrivalKnown = true)
    private val stops = listOf(stop("a", 1, "DELIVERED", -23.0112, -46.8291), stop("b", 2, "NEXT", -22.9987, -46.8478),
        stop("c", 3, "ON_ROUTE", -23.0149, -46.8402))

    private fun show(status: String = "ON_ROUTE", withImage: Boolean = true) {
        if (withImage) fake.mapImage = { width, height, _ -> RouteMap(width, height, MapFrame(-46.8389, -23.0068, 12.0), image) }
        val route = CourierRoute("route-1", status, 1, if (status == "ON_ROUTE") "b" else null, true,
            StoreContact("Cozinha da Vila", null, "Rua da Loja, 10", -23.0058, -46.8389),
            stops.map { if (status == "RETURNING") it.copy(status = "DELIVERED") else if (status == "PREPARING") it.copy(status = "ASSIGNED") else it })
        val store = Store("r-1", "Cozinha da Vila", "ACTIVE")
        val home = CourierHome(listOf(store), Shift("s", "r-1", store.name, if (status == "PREPARING") "AVAILABLE" else "ON_ROUTE", null), route)
        val maps = RouteMaps(fake)
        val actions = WorkActions(requestShift = {}, endShift = {}, startRoute = {}, complete = { _, _ -> }, fail = { _, _, _, _ -> },
            arrive = {}, retry = {}, navigate = { opened += it }, dial = {}, maps = maps)
        compose.setContent {
            CompositionLocalProvider(LocalLiveStreets provides streets) {
                CourierTheme { Surface(color = MaterialTheme.colorScheme.background) { HomeContent(WorkState(home = home, loading = false), route, actions) } }
            }
        }
        compose.waitForIdle()
    }

    private fun open(status: String = "ON_ROUTE") {
        show(status)
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
    }

    @Test fun theStripTakesTheTitlesPlaceAndOpensTheLargeMap() {
        show()
        compose.onNodeWithTag("route-map").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("Minha rota").fetchSemanticsNodes().size)
        compose.onNodeWithText("Entrega 2 de 3").assertIsDisplayed()
        compose.onNodeWithText("Deslize ao chegar no cliente").assertIsDisplayed()
        assertEquals("the large one only when it opens", listOf("route"), fake.mapCalls)

        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        // It opens at the delivery that is next.
        compose.onNodeWithContentDescription("Entrega 2: Cliente 2").assertIsDisplayed().assertIsSelected().assertHeightIsAtLeast(48.dp)
        compose.onNodeWithContentDescription("Navegar até Cliente 2").performClick()
        assertTrue(opened.single().startsWith("geo:0,0?q=Rua"))
        compose.onNodeWithContentDescription("Fechar o mapa").performClick()
        compose.waitForIdle()
        assertEquals(0, compose.onAllNodesWithTag("route-map-full").fetchSemanticsNodes().size)
        assertEquals("the map ends with the screen", null, streets.camera)
        assertEquals(listOf("route", "live"), fake.mapCalls)
    }

    @Test fun aPinBringsItsCard() {
        open()
        compose.onNodeWithContentDescription("Entrega 3: Cliente 3").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("map-card-3").assertIsDisplayed()
        compose.onNodeWithContentDescription("Entrega 3: Cliente 3").assertIsSelected()
    }

    @Test fun theButtonGoesToTheDeliveryAndBack() {
        open()
        compose.onNodeWithContentDescription("Ver a entrega de perto").performClick()
        compose.waitForIdle()
        assertEquals(-46.8478, camera.frame.longitude, 0.0001)
        assertEquals(-22.9987, camera.frame.latitude, 0.0001)
        assertTrue(camera.frame.zoom > 16)
        // Up close, another card takes the map to its delivery, at the same zoom.
        compose.onNodeWithTag("map-card-2").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertEquals(-46.8402, camera.frame.longitude, 0.0001)
        compose.onNodeWithContentDescription("Ver a rota toda").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Entrega 1: Cliente 1").assertIsDisplayed()
        compose.onNodeWithContentDescription("Ver a entrega de perto").assertIsDisplayed()
    }

    @Test fun thePinsFollowTheMapAndTheWayBackAppears() {
        open()
        val whole = camera.frame
        val before = compose.onNodeWithContentDescription("Entrega 3: Cliente 3").getUnclippedBoundsInRoot()
        // The map slid 100 dp to the left under the finger.
        compose.runOnIdle { camera.frame = whole.copy(longitude = whole.longitude + 100 * 360 / (512 * 2.0.pow(whole.zoom))) }
        val after = compose.onNodeWithContentDescription("Entrega 3: Cliente 3").getUnclippedBoundsInRoot()
        assertEquals(before.left.value - 100, after.left.value, 1.5f)
        assertEquals(before.top.value, after.top.value, 1.5f)
        compose.onNodeWithContentDescription("Ver a entrega de perto").assertIsDisplayed()
        // Slid until the route is out of sight.
        compose.runOnIdle { camera.frame = whole.copy(longitude = whole.longitude + 1) }
        compose.onNodeWithContentDescription("Ver a rota toda").performClick()
        compose.waitForIdle()
        assertEquals(whole, camera.frame)
    }

    @Test fun withoutTheStreetsTheCardsAreStillThere() {
        fake.liveAccess = null
        open()
        compose.onNodeWithText("O mapa não abriu agora. As entregas continuam aqui embaixo.").assertIsDisplayed()
        compose.onNodeWithTag("map-card-2").assertIsDisplayed()
        assertEquals("no map without what draws it", null, streets.camera)
        // The signal is back.
        fake.liveAccess = LiveMapAccess("pk.test", "dark", "light")
        compose.mainClock.advanceTimeBy(6_000)
        compose.waitUntil(5_000) { streets.camera != null }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Entrega 2: Cliente 2").assertIsDisplayed()
    }

    @Test fun beforeLeavingTheListFollowsTheNumbersOfTheMap() {
        show("PREPARING")
        compose.onNodeWithTag("route-map").assertIsDisplayed()
        compose.onNodeWithText("Deslize para iniciar a rota").assertIsDisplayed()
        compose.onNodeWithText("Cliente 3").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("map-card-3").assertIsDisplayed()
    }

    @Test fun onTheWayBackTheMapShowsTheStore() {
        show("RETURNING")
        compose.onNodeWithText("Volte para a loja").assertIsDisplayed()
        compose.onNodeWithText("Navegar").performClick()
        assertTrue(opened.single().startsWith("geo:0,0?q=Rua"))
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Navegar até a loja").assertIsDisplayed()
    }

    @Test fun withoutAnImageTheRouteIsAsBefore() {
        show(withImage = false)
        assertEquals(0, compose.onAllNodesWithTag("route-map").fetchSemanticsNodes().size)
        compose.onNodeWithText("Minha rota").assertIsDisplayed()
        compose.onNodeWithText("Em rota").assertIsDisplayed()
        compose.onNodeWithText("Deslize ao chegar no cliente").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "pt-rBR-w360dp-h640dp-mdpi") fun onASmallPhoneTheMapIsOneTapAway() {
        show()
        assertEquals("asked for only when opened", emptyList<String>(), fake.mapCalls)
        // The button takes the title's place, so the swipe is no lower than before.
        assertEquals(0, compose.onAllNodesWithText("Minha rota").fetchSemanticsNodes().size)
        compose.onNodeWithText("Ver as entregas no mapa").assertHeightIsAtLeast(20.dp).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("map-card-2").assertIsDisplayed()
        assertEquals(listOf("live"), fake.mapCalls)
    }
}
