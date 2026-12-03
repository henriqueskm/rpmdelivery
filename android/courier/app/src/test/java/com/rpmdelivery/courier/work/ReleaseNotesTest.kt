package com.rpmdelivery.courier.work

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.ui.screens.NotesDialog
import com.rpmdelivery.courier.ui.theme.CourierTheme
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReleaseNotesTest {
    @get:Rule val compose = createComposeRule()

    @Test fun notesShowOnceAfterAnUpdateAndNeverOnAFreshInstall() {
        assertTrue("updated from 1.0.5, never recorded", notesDue(seen = -1, current = 10, freshInstall = false))
        assertFalse("a new courier has nothing new to read", notesDue(seen = -1, current = 10, freshInstall = true))
        assertFalse("already seen", notesDue(seen = 10, current = 10, freshInstall = false))
        assertTrue("the next update shows its own", notesDue(seen = 10, current = 11, freshInstall = false))
        assertTrue(BuildConfig.VERSION_NAME.startsWith(RELEASE_NOTES.version))
    }

    @Test fun theNotesSayWhatIsNewAndCloseWithOneTap() {
        var closed = false
        compose.setContent { CourierTheme { NotesDialog(onClose = { closed = true }) } }
        compose.onNodeWithText("Novidades da versão ${RELEASE_NOTES.version}").assertIsDisplayed()
        compose.onNodeWithText(RELEASE_NOTES.items.first().first).assertIsDisplayed()
        compose.onNodeWithText("Entendi").assertHeightIsAtLeast(48.dp).performClick()
        assertTrue(closed)
    }
}
