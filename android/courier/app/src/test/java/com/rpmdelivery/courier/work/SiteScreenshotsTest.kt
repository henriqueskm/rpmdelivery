package com.rpmdelivery.courier.work

import android.Manifest
import android.app.Application
import android.location.Location
import android.location.LocationManager
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.theme.CourierTheme
import com.rpmdelivery.courier.ui.theme.ThemePreference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The courier screens shown on the public site (public/site/app-*.webp), drawn at 3x so they stay sharp there.
 * Run: gradlew :app:testDebugUnitTest --tests "*SiteScreenshotsTest"; PNGs in build/outputs/demo-screenshots/site-*.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SiteScreenshotsTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val fake = FakeWork()
    private val auth = FakeAuth().apply { current = completeProfile }
    private lateinit var work: WorkController
    @After fun cleanup() { scope.cancel(); ThemePreference.reset() }

    private fun show() {
        val app: Application = ApplicationProvider.getApplicationContext()
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS,
            Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        val manager = app.getSystemService(android.content.Context.LOCATION_SERVICE) as LocationManager
        shadowOf(manager).setProviderEnabled(LocationManager.GPS_PROVIDER, true)
        shadowOf(manager).setLastKnownLocation(LocationManager.GPS_PROVIDER, Location(LocationManager.GPS_PROVIDER).apply {
            latitude = -23.0058; longitude = -46.8389; accuracy = 8f; time = System.currentTimeMillis()
        })
        val controller = AuthController(auth, scope)
        work = WorkController(fake, scope, onExpired = { controller.sessionExpired() }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
    }

    @Test fun routeOnTheWay() {
        fake.home = fake.home.copy(today = Today(4, 3000, 2800, 5800),
            shift = Shift("shift-1", "r-1", "Cozinha da Vila", "ON_ROUTE", null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.copy(status = "ON_ROUTE", pickupReleased = true, nextDeliveryId = "d-1",
            stops = fake.home.route!!.stops.mapIndexed { i, stop -> stop.copy(status = if (i == 0) "NEXT" else "ON_ROUTE") }))
        show()
        compose.onNodeWithText("Minha rota").assertExists()
        captureEvidence(compose, "site-app-rota")
    }

    @Test fun dayInLine() {
        fake.home = fake.home.copy(today = Today(3, 3000, 2100, 5100),
            shift = Shift("shift-1", "r-1", "Cozinha da Vila", "AVAILABLE", 1, "2026-11-14T13:42:00+00:00"))
        show()
        compose.onNodeWithText("Seu dia").performScrollTo()
        compose.waitForIdle()
        captureEvidence(compose, "site-app-dia")
    }

    @Test fun chatWithTheStore() {
        show()
        compose.onNodeWithText("Pedir turno").performScrollTo().performClick()
        fake.approve(); fake.storeSays("Pode vir buscar")
        compose.runOnIdle { work.refresh() }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Conversar com a loja, 1 mensagem nova").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Estou chegando").performClick()
        compose.waitForIdle()
        captureEvidence(compose, "site-app-chat")
    }
}
