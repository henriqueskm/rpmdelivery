package com.rpmdelivery.courier.work

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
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

/** The still map on the route's screen: the strip, the full screen with the cards, the zoom, and the screen without it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w412dp-h915dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RouteMapScreenTest {
    @get:Rule val compose = createComposeRule()
    private val fake = FakeWork()
    private val opened = mutableListOf<String>()
    // One gray point, stretched: the streets do not matter here.
    private val image = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==")

    private fun stop(id: String, number: Int, status: String, latitude: Double, longitude: Double) =
        Stop(id, number, status, false, "Cliente $number", "Rua $number, $number", null, "Centro", null, null, latitude, longitude, null, 0,
            StopPayment("PAID", null, null), arrivalKnown = true)
    private val stops = listOf(stop("a", 1, "DELIVERED", -23.0112, -46.8291), stop("b", 2, "NEXT", -22.9987, -46.8478),
        stop("c", 3, "ON_ROUTE", -23.0149, -46.8402))

    private fun show(status: String = "ON_ROUTE", withImage: Boolean = true) {
        if (withImage) fake.mapImage = { width, height, _, near ->
            RouteMap(width, height, near ?: MapFrame(-46.8389, -23.0068, if (height > 300) 13.0 else 12.0), image)
        }
        val route = CourierRoute("route-1", status, 1, if (status == "ON_ROUTE") "b" else null, true,
            StoreContact("Cozinha da Vila", null, "Rua da Loja, 10", -23.0058, -46.8389),
            stops.map { if (status == "RETURNING") it.copy(status = "DELIVERED") else if (status == "PREPARING") it.copy(status = "ASSIGNED") else it })
        val store = Store("r-1", "Cozinha da Vila", "ACTIVE")
        val home = CourierHome(listOf(store), Shift("s", "r-1", store.name, if (status == "PREPARING") "AVAILABLE" else "ON_ROUTE", null), route)
        val maps = RouteMaps(fake)
        val actions = WorkActions(requestShift = {}, endShift = {}, startRoute = {}, complete = { _, _ -> }, fail = { _, _, _, _ -> },
            arrive = {}, retry = {}, navigate = { opened += it }, dial = {}, maps = maps)
        compose.setContent {
            CourierTheme { Surface(color = MaterialTheme.colorScheme.background) { HomeContent(WorkState(home = home, loading = false), route, actions) } }
        }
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
    }

    @Test fun aPinBringsItsCard() {
        show()
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Entrega 3: Cliente 3").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("map-card-3").assertIsDisplayed()
        compose.onNodeWithContentDescription("Entrega 3: Cliente 3").assertIsSelected()
    }

    @Test fun zoomingInOnADeliveryBringsItsStreetsOnce() {
        show()
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ver a entrega de perto").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitUntil(5_000) { fake.mapCalls.lastOrNull() == "near" }
        // The pin goes to the middle, the same size.
        compose.onNodeWithContentDescription("Entrega 2: Cliente 2").assertIsDisplayed()
        compose.onNodeWithContentDescription("Ver a rota toda").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.onNodeWithContentDescription("Ver a entrega de perto").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        assertEquals(listOf("route", "route", "near"), fake.mapCalls)
    }

    @Test fun awayFromEveryDeliveryTheStreetsAreSharpToo() {
        show()
        val asked = mutableListOf<MapFrame>()
        val answer = fake.mapImage
        fake.mapImage = { width, height, dark, near -> near?.let { asked += it }; answer(width, height, dark, near) }
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ver a entrega de perto").performClick()
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitUntil(5_000) { asked.size == 1 }
        // The middle of the screen is the delivery, and then what the finger brought there.
        assertEquals(-46.8478, asked[0].longitude, 0.0001)
        assertEquals(-22.9987, asked[0].latitude, 0.0001)
        compose.onNodeWithTag("route-map-full").performTouchInput {
            down(Offset(width * 0.9f, height * 0.3f))
            repeat(10) { moveBy(Offset(-width * 0.08f, 0f)) }
            up()
        }
        compose.mainClock.advanceTimeBy(2_000)
        // The release may reach the screen after that time: the clock goes on until its image is asked for, and then no other follows.
        compose.waitUntil(5_000) { asked.size >= 2 }
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        assertEquals("one image where the finger stopped: $asked", 2, asked.size)
        assertTrue(asked[1].longitude > asked[0].longitude)
        assertEquals(asked[0].zoom, asked[1].zoom, 0.001)
    }

    @Test fun twoFingersZoomToo() {
        show()
        compose.onNodeWithTag("route-map").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("route-map-full").performTouchInput {
            val middle = Offset(width * 0.5f, height * 0.3f)
            down(0, middle - Offset(30f, 0f)); down(1, middle + Offset(30f, 0f))
            repeat(6) { step ->
                updatePointerTo(0, middle - Offset(30f + step * 22, 0f)); updatePointerTo(1, middle + Offset(30f + step * 22, 0f)); move()
            }
            up(0); up(1)
        }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Ver a rota toda").assertIsDisplayed()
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
        assertEquals(listOf("route"), fake.mapCalls)
    }
}
