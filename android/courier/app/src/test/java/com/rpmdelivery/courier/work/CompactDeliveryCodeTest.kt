package com.rpmdelivery.courier.work

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.components.DeliveryCodeDialog
import com.rpmdelivery.courier.ui.theme.CourierTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The iFood code on a small phone with the Android font made bigger: the button takes the place of the
 * "Entregue" swipe without making the stop scroll, and the code card fits above the keyboard.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w360dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CompactDeliveryCodeTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    @After fun cleanup() { scope.cancel() }

    private var current: Pair<FakeWork, WorkController>? = null

    /** The server now says (or no longer says) that the stop needs iFood's code; the app reads it again. */
    private fun swap(codeRequired: Boolean) {
        val (fake, work) = current!!
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(stops = route.stops.map { if (it.deliveryId == "d-1") it.copy(codeRequired = codeRequired) else it })
        })
        compose.runOnIdle { work.refresh() }
        compose.waitForIdle()
    }

    /** The stop on the street, with or without iFood's code, at font scale [font]. */
    private fun showStop(codeRequired: Boolean, font: Float): Pair<FakeWork, WorkController> {
        org.robolectric.Shadows.shadowOf(androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>())
            .grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.POST_NOTIFICATIONS)
        val fake = FakeWork()
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.let { route ->
            route.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1", stops = route.stops.mapIndexed { index, stop ->
                if (index == 0) stop.copy(status = "NEXT", codeRequired = codeRequired) else stop.copy(status = "ON_ROUTE")
            })
        })
        fake.deliveryCodes["d-1"] = "4821"
        val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
        val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, font)) { CourierTheme { CourierApp(controller, work) } }
        }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
        current = fake to work
        return fake to work
    }

    /** How far the stop above the route sheet can scroll (0: it all fits). */
    private fun stopScrollRange(): Float {
        val node = compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange) and
            hasAnyDescendant(hasTestTag("next-stop")), useUnmergedTree = true).fetchSemanticsNode()
        return node.config[SemanticsProperties.VerticalScrollAxisRange].maxValue()
    }

    @Test fun theCodeButtonTakesTheSwipesPlaceWithoutAddingScroll() {
        // The same stop with the swipe, then with the code button: the stop must not grow.
        showStop(codeRequired = false, font = 1.3f)
        val swipe = compose.onNodeWithText("Deslize para confirmar a entrega").performScrollTo().getUnclippedBoundsInRoot()
        val withSwipe = stopScrollRange()
        swap(codeRequired = true)
        val button = compose.onNodeWithText("Digitar código de entrega").performScrollTo().assertIsDisplayed()
            .assertHeightIsAtLeast(64.dp).getUnclippedBoundsInRoot()
        assertTrue("the stop scrolls no more than with the swipe ($withSwipe)", stopScrollRange() <= withSwipe)
        assertTrue("no taller than the swipe", (button.bottom - button.top) <= (swipe.bottom - swipe.top))
        compose.onNodeWithText("Não consegui entregar").performScrollTo().assertIsDisplayed()
        assertTrue("no swipe on a code stop", compose.onAllNodesWithTextCount("Deslize para confirmar a entrega") == 0)
        captureEvidence(compose, "work-10-ifood-code-button-360x640-font130")
    }

    @Test fun atNormalFontTheStopFitsWithTheCodeButton() {
        showStop(codeRequired = false, font = 1f)
        val withSwipe = stopScrollRange()
        swap(codeRequired = true)
        captureEvidence(compose, "work-13-ifood-code-button-360x640-font100")
        assertTrue("the stop scrolls no more than with the swipe ($withSwipe)", stopScrollRange() <= withSwipe)
        compose.onNodeWithText("Digitar código de entrega").performScrollTo().assertIsDisplayed()
    }

    @Test fun theCardOpensInTheMiddleAndAWrongCodeSaysSo() {
        val (fake, _) = showStop(codeRequired = true, font = 1.3f)
        compose.onNodeWithText("Digitar código de entrega").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNode(isDialog()).assertIsDisplayed()
        compose.onNodeWithText("Código de entrega do iFood").assertIsDisplayed()
        compose.onNodeWithText("Confirmar").assertIsNotEnabled()
        compose.onNodeWithTag("delivery-code-card").assertIsDisplayed()
        captureEvidence(compose, "work-11-ifood-code-card-360-font130")

        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Código de 4 números")))
            .performTextInput("1111")
        compose.onNodeWithText("Confirmar").assertIsEnabled().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Código não confere. Peça de novo ao cliente.").assertIsDisplayed()
        compose.onNodeWithText("Confirmar").assertIsNotEnabled() // the digits were erased
        captureEvidence(compose, "work-12-ifood-code-wrong-360-font130")

        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Código de 4 números")))
            .performTextInput("4821")
        compose.onNodeWithText("Confirmar").performClick()
        compose.waitForIdle()
        assertTrue(compose.onAllNodesWithTextCount("Código de entrega do iFood") == 0)
        assertEquals(listOf("1111", "4821"), fake.codesTyped)
    }

    @Test fun cancelClosesTheCard() {
        val (fake, _) = showStop(codeRequired = true, font = 1.3f)
        compose.onNodeWithText("Digitar código de entrega").performScrollTo().performClick()
        compose.onNodeWithText("Cancelar").performClick()
        compose.waitForIdle()
        assertTrue(compose.onAllNodesWithTextCount("Código de entrega do iFood") == 0)
        compose.onNodeWithText("Digitar código de entrega").performScrollTo().assertIsDisplayed()
        assertTrue(fake.codesTyped.isEmpty())
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTextCount(text: String) =
        onAllNodes(androidx.compose.ui.test.hasText(text)).fetchSemanticsNodes().size
}

/** The card alone, at the height left above a keyboard on a small phone. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w360dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DeliveryCodeCardSizeTest {
    @get:Rule val compose = createComposeRule()

    @Test fun theCardFitsAboveAKeyboardAt360WithFont130() {
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1.3f)) {
                CourierTheme {
                    DeliveryCodeDialog(CodePrompt("d-1", "Helena Prado", error = "Código não confere. Peça de novo ao cliente."),
                        onConfirm = {}, onCancel = {})
                }
            }
        }
        val card = compose.onNodeWithTag("delivery-code-card").assertIsDisplayed().getUnclippedBoundsInRoot()
        // A phone keyboard takes about 260-300 dp of a 640 dp screen: the card, error included, must fit in the rest.
        val height = card.bottom - card.top
        assertTrue("card is $height", height <= 320.dp)
        assertTrue(card.left >= 0.dp && card.right <= 360.dp)
        compose.onNodeWithText("Confirmar").assertHeightIsAtLeast(48.dp)
        compose.onNodeWithText("Cancelar").assertHeightIsAtLeast(48.dp)
    }
}
