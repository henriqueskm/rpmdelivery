package com.rpmdelivery.courier.work

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.screens.AlertCheck
import com.rpmdelivery.courier.ui.screens.WorkScreen
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.theme.CourierTheme
import com.rpmdelivery.courier.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Waiting in line on a small phone with large text, a long store name and a two-digit place. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w320dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QueueScreenTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val fake = FakeWork()
    @After fun cleanup() { scope.cancel(); ThemePreference.reset() }

    private var fixed = 0
    private fun check(on: Boolean) = AlertCheck("Notificações", R.drawable.line_bell, "Toca na sua vez e na liberação",
        "As notificações estão desligadas.", on) { fixed++ }
    private fun show(position: Int, checks: List<AlertCheck>, font: Float = 1.5f) {
        fake.home = fake.home.copy(today = Today(14, 12_000, 111_800, 123_800), shift = Shift("shift-1", "r-1",
            "Restaurante e Pizzaria Dona Maria da Conceição", "AVAILABLE", position))
        val work = WorkController(fake, scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, font)) { CourierTheme { WorkScreen(work, completeProfile, checks) { } } }
        }
        compose.runOnIdle { work.refresh() }
        compose.waitForIdle()
    }

    @Test fun whatIsOffIsSaidOnceAndFixedWithOneTap() {
        show(position = 12, checks = listOf(check(on = false)))
        compose.onNodeWithText("12º").assertIsDisplayed()
        compose.onNodeWithText("11 motoboys na sua frente").assertIsDisplayed()
        compose.onNodeWithContentDescription("Loja Restaurante e Pizzaria Dona Maria da Conceição").assertExists()
        captureEvidence(compose, "queue-01-320-font150")
        compose.onNodeWithText("As notificações estão desligadas.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithContentDescription("Resolver: Notificações").performScrollTo().assertHeightIsAtLeast(48.dp).performClick()
        assertEquals(1, fixed)
        compose.onNodeWithText("Encerrar turno").performScrollTo().assertIsDisplayed()
        captureEvidence(compose, "queue-02-320-font150")
    }

    @Test fun withEverythingOnTheCourierCanPutThePhoneAway() {
        show(position = 1, checks = listOf(check(on = true)), font = 1f)
        compose.onNodeWithText("Você é o próximo").assertIsDisplayed()
        compose.onNodeWithText("A próxima rota é sua").assertIsDisplayed()
        compose.onNodeWithText("Pode guardar o celular").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Resolver").assertDoesNotExist()
        captureEvidence(compose, "queue-03-first-320")
    }
}
