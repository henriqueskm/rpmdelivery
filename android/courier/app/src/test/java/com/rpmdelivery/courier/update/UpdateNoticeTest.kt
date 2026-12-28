package com.rpmdelivery.courier.update

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.shift.ShiftNotifications
import com.rpmdelivery.courier.ui.components.UpdateNotice
import com.rpmdelivery.courier.ui.components.UpdatePrompt
import com.rpmdelivery.courier.ui.theme.CourierTheme
import java.io.File
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UpdateNoticeTest {
    @get:Rule val compose = createComposeRule()
    private val app: Application get() = RuntimeEnvironment.getApplication()

    @Test fun eachStepSaysWhatToDoWithOneButton() {
        val tapped = mutableListOf<String>()
        fun prompt(state: UpdateState, allowed: Boolean = true) = UpdatePrompt(state, allowed,
            download = { tapped += "download" }, install = { tapped += "install" }, browser = { tapped += "browser" })
        var shown by mutableStateOf<UpdatePrompt?>(null)
        compose.setContent { CourierTheme { Surface(color = MaterialTheme.colorScheme.background) { UpdateNotice(shown) } } }
        compose.onNode(hasTestTag("app-update")).assertDoesNotExist()
        shown = prompt(UpdateState.None)
        compose.onNode(hasTestTag("app-update")).assertDoesNotExist()

        shown = prompt(UpdateState.Available("1.0.20"))
        compose.onNodeWithText("Versão nova do app").assertIsDisplayed()
        captureEvidence(compose, "app-update-available")
        compose.onNodeWithText("Atualizar").assertHeightIsAtLeast(48.dp).performClick()

        shown = prompt(UpdateState.Downloading("1.0.20", 42))
        compose.onNodeWithText("42%").assertIsDisplayed()
        compose.onNodeWithText("Atualizar").assertDoesNotExist()

        shown = prompt(UpdateState.Ready("1.0.20", File("x")), allowed = false)
        compose.onNodeWithText("Permitir").performClick()
        shown = prompt(UpdateState.Ready("1.0.20", File("x")))
        compose.onNodeWithText("Instalar").performClick()

        shown = prompt(UpdateState.Failed("1.0.20"))
        captureEvidence(compose, "app-update-failed")
        compose.onNodeWithContentDescription("Tentar de novo").performClick()
        compose.onNodeWithText("Baixar pelo navegador").assertHeightIsAtLeast(48.dp).performClick()
        compose.runOnIdle { assertEquals(listOf("download", "install", "install", "download", "browser"), tapped) }
    }

    @Test fun androidsInstallerGetsOnlyTheDownloadedFile() {
        val apk = File(app.cacheDir, "update/RpmDelivery-Motoboy-1.0.20.apk").apply { parentFile?.mkdirs(); writeText("apk") }
        assertTrue(Installer.open(app, apk, inShift = false))
        val sent = shadowOf(app).nextStartedActivity
        assertEquals("application/vnd.android.package-archive", sent.type)
        assertEquals("content", sent.data?.scheme)
        assertEquals("${app.packageName}.update", sent.data?.authority)
        assertTrue(sent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Installer.permissionPage(app).action)
    }

    @Test fun aFileThatIsNotTheAppIsRefused() {
        assertFalse(Installer.isUpdate(app, File(app.cacheDir, "cut.apk").apply { writeText("not an apk") }))
        assertFalse(Installer.isUpdate(app, File(app.cacheDir, "missing.apk")))
    }

    @Test fun afterUpdatingInAShiftTheCourierIsCalledBackOnce() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val replaced = Intent(Intent.ACTION_MY_PACKAGE_REPLACED)
        val apk = File(app.cacheDir, "update/x.apk").apply { parentFile?.mkdirs(); writeText("apk") }

        Installer.open(app, apk, inShift = false)
        UpdatedReceiver().onReceive(app, replaced)
        assertNull("off duty there is nothing to come back to", shadowOf(manager).getNotification(ShiftNotifications.UPDATED_ID))

        Installer.open(app, apk, inShift = true)
        UpdatedReceiver().onReceive(app, replaced)
        assertNotNull(shadowOf(manager).getNotification(ShiftNotifications.UPDATED_ID))
        manager.cancelAll()
        UpdatedReceiver().onReceive(app, replaced)
        assertNull(shadowOf(manager).getNotification(ShiftNotifications.UPDATED_ID))
    }
}
