package com.rpmdelivery.courier.work

import android.app.Application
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
import androidx.test.core.app.ApplicationProvider
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.screens.TutorialScreen
import com.rpmdelivery.courier.ui.screens.tutorialPages
import com.rpmdelivery.courier.ui.theme.CourierTheme
import com.rpmdelivery.courier.ui.theme.ThemeMode
import com.rpmdelivery.courier.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TutorialTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val app: Application get() = ApplicationProvider.getApplicationContext()
    @After fun cleanup() { scope.cancel(); ThemePreference.reset() }

    private val titles = tutorialPages(completeProfile).map { it.title }

    @Test fun aNewInstallWaitsForTheWalkthroughAndAnUpdateDoesNot() {
        assertEquals("a new courier sees it once", TutorialSeen.PENDING, tutorialStart(stored = null, freshInstall = true))
        assertEquals("a courier who already used the app finds it in Ajuda", TutorialSeen.SEEN, tutorialStart(stored = null, freshInstall = false))
        // Once decided, the answer stays: an update before the first Início still shows it, and it never comes back.
        assertEquals(TutorialSeen.PENDING, tutorialStart(stored = TutorialSeen.PENDING, freshInstall = false))
        assertEquals(TutorialSeen.SEEN, tutorialStart(stored = TutorialSeen.SEEN, freshInstall = true))
        assertFalse("screens never opened by the app start show no walkthrough", TutorialSeen.due(app))
    }

    @Test fun eachPageHasItsPictureAndTextAndNextGoesToTheEnd() {
        var done = 0
        compose.setContent { CourierTheme { TutorialScreen(completeProfile, onDone = { done++ }) } }
        assertEquals(8, titles.size)
        compose.onNodeWithText("Boas-vindas, Pessoa!").assertIsDisplayed()
        compose.onNodeWithText("Voltar").assertDoesNotExist()
        titles.forEachIndexed { index, title ->
            compose.onNodeWithText(title).assertIsDisplayed()
            compose.onNodeWithText("Passo ${index + 1} de ${titles.size}").assertIsDisplayed()
            captureEvidence(compose, "tutorial-%02d-390".format(index + 1))
            if (index < titles.lastIndex) {
                compose.onNodeWithText("Pular").assertHeightIsAtLeast(48.dp)
                compose.onNodeWithText("Próximo").assertHeightIsAtLeast(56.dp).performClick()
                compose.waitForIdle()
            }
        }
        // The pictures are drawn, not read: a screen reader hears what each one shows instead of its buttons.
        compose.onNodeWithContentDescription("Exemplo do menu aberto, com Início, Estabelecimentos, Ganhos, Meu cadastro, Avisos e permissões, Ajuda e Relatar erro ou sugestão").assertIsDisplayed()
        compose.onNodeWithText("Pular").assertDoesNotExist()
        compose.onNodeWithText("Voltar").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(titles[titles.lastIndex - 1]).assertIsDisplayed()
        compose.onNodeWithText("Próximo").performClick()
        compose.waitForIdle()
        assertEquals(0, done)
        compose.onNodeWithText("Começar").performClick()
        assertEquals(1, done)
    }

    @Test fun skipLeavesAtAnyPage() {
        var done = false
        compose.setContent { CourierTheme { TutorialScreen(completeProfile, onDone = { done = true }) } }
        compose.onNodeWithText("Próximo").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Pular").performClick()
        assertTrue(done)
    }

    @Test fun theFirstInicioOpensTheWalkthroughOnceAndAjudaOpensItAgain() {
        // As MainActivity leaves it on a new install (the screens here start without MainActivity).
        app.getSharedPreferences("rpm_app", android.content.Context.MODE_PRIVATE).edit().putString("tutorial", TutorialSeen.PENDING).commit()
        assertTrue(TutorialSeen.due(app))
        val controller = AuthController(FakeAuth().apply { current = completeProfile }, scope)
        val work = WorkController(FakeWork(), scope, onExpired = { }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
        compose.onNodeWithText("Boas-vindas, Pessoa!").assertIsDisplayed()
        compose.onNodeWithText("Pular").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Pronto para começar?").performScrollTo().assertIsDisplayed()
        assertFalse("seen once is enough", TutorialSeen.due(app))

        compose.onNodeWithContentDescription("Abrir menu").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ajuda").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver o passo a passo do app").performScrollTo().assertHeightIsAtLeast(56.dp)
        captureEvidence(compose, "tutorial-help-390")
        compose.onNodeWithText("Ver o passo a passo do app").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Passo 1 de ${titles.size}").assertIsDisplayed()
        compose.onNodeWithText("Pular").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Ver o passo a passo do app").performScrollTo().assertIsDisplayed()
    }

    @Test fun darkModeDrawsThePicturesDarkToo() {
        ThemePreference.set(app, ThemeMode.Dark)
        compose.setContent { CourierTheme { TutorialScreen(completeProfile, onDone = { }) } }
        repeat(5) { compose.onNodeWithText("Próximo").performClick(); compose.waitForIdle() }
        compose.onNodeWithText(titles[5]).assertIsDisplayed()
        captureEvidence(compose, "tutorial-dark-06-390")
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w360dp-h640dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CompactTutorialTest {
    @get:Rule val compose = createComposeRule()

    @Test fun smallPhoneWithLargeFontKeepsTheTextAndTheButtons() {
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1.3f)) { CourierTheme { TutorialScreen(completeProfile, onDone = { }) } }
        }
        repeat(5) { compose.onNodeWithText("Próximo").performClick(); compose.waitForIdle() }
        // The longest text: it scrolls under the picture, and the buttons stay on screen.
        compose.onNodeWithText("Não deu certo?", substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Próximo").assertIsDisplayed().assertHeightIsAtLeast(56.dp)
        compose.onNodeWithText("Voltar").assertIsDisplayed()
        captureEvidence(compose, "tutorial-06-360x640-font130")
    }
}
