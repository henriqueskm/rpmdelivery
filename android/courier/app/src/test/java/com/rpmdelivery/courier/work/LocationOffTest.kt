package com.rpmdelivery.courier.work

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.location.LocationManager
import android.provider.Settings
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.rpmdelivery.courier.auth.AuthController
import com.rpmdelivery.courier.auth.FakeAuth
import com.rpmdelivery.courier.auth.completeProfile
import com.rpmdelivery.courier.captureEvidence
import com.rpmdelivery.courier.shift.ShiftNotifications
import com.rpmdelivery.courier.ui.CourierApp
import com.rpmdelivery.courier.ui.theme.CourierTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Phone test 2026-12-08: in the middle of a delivery the phone's location was off and the app said nothing.
 * On the street the app now says so on screen (a card over the route and a line on it) and on the phone's
 * notifications, with the button that turns it on.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "pt-rBR-w390dp-h844dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LocationOffTest {
    @get:Rule val compose = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val fake = FakeWork()
    private val auth = FakeAuth().apply { current = completeProfile }
    private val app: Application get() = ApplicationProvider.getApplicationContext()
    private val locations get() = app.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    @After fun cleanup() { scope.cancel() }

    private fun onTheStreet(status: String = "ON_ROUTE") {
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", status, null))
        fake.assign()
        fake.home = fake.home.copy(route = fake.home.route!!.copy(status = status, pickupReleased = true,
            nextDeliveryId = if (status == "ON_ROUTE") "d-1" else null,
            stops = fake.home.route!!.stops.mapIndexed { i, stop -> stop.copy(status = if (i == 0) "NEXT" else "ON_ROUTE") }))
    }

    private fun show() {
        val controller = AuthController(auth, scope)
        val work = WorkController(fake, scope, onExpired = { controller.sessionExpired() }, refreshMillis = 3_600_000)
        compose.setContent { CourierTheme { CourierApp(controller, work) } }
        compose.runOnIdle { controller.restore() }
        compose.waitForIdle()
    }

    /** The card over the route repeats the line's words: look inside the card only. */
    private fun inAlert(text: String) = compose.onNode(hasText(text) and hasAnyAncestor(hasTestTag("location-alert")))

    private fun allowed() = shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS,
        Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)

    @Test fun whatIsOffComesFirstAndTheReminderRingsEveryTwoMinutes() {
        assertEquals(LocationProblem.NO_PERMISSION, locationProblem(permitted = false, enabled = true))
        assertEquals("the permission first: the switch alone gives nothing", LocationProblem.NO_PERMISSION,
            locationProblem(permitted = false, enabled = false))
        assertEquals(LocationProblem.SWITCHED_OFF, locationProblem(permitted = true, enabled = false))
        assertNull(locationProblem(permitted = true, enabled = true))

        assertFalse("nothing off, nothing rings", locationReminderDue(null, null, 0, 1_000_000))
        assertTrue("rings the moment it goes off", locationReminderDue(LocationProblem.SWITCHED_OFF, null, 0, 1_000))
        assertFalse("not again a minute later", locationReminderDue(LocationProblem.SWITCHED_OFF, LocationProblem.SWITCHED_OFF, 1_000, 61_000))
        assertTrue("again after two minutes", locationReminderDue(LocationProblem.SWITCHED_OFF, LocationProblem.SWITCHED_OFF, 1_000, 121_000))
        assertTrue("a new reason rings at once", locationReminderDue(LocationProblem.NO_PERMISSION, LocationProblem.SWITCHED_OFF, 1_000, 2_000))
    }

    /** 1.0.16: the store sees "Sem GPS · 5 min" on its panel. The app tells it on each change, and only then. */
    @Test fun theStoreIsToldWhenTheLocationGoesOffAndComesBackOnlyOnChange() {
        assertNull("off the street the store is never told", locationReportDue(null, LocationProblem.SWITCHED_OFF, null))
        val working = LocationReport("route-1", null)
        assertEquals("the first read of a route clears what a closed app may have left", working,
            locationReportDue("route-1", null, null))
        assertNull("nothing new: no call", locationReportDue("route-1", null, working))
        val off = LocationReport("route-1", LocationProblem.SWITCHED_OFF)
        assertEquals(off, locationReportDue("route-1", LocationProblem.SWITCHED_OFF, working))
        assertNull(locationReportDue("route-1", LocationProblem.SWITCHED_OFF, off))
        assertEquals("the permission goes too", LocationReport("route-1", LocationProblem.NO_PERMISSION),
            locationReportDue("route-1", LocationProblem.NO_PERMISSION, off))
        assertEquals("back on", working, locationReportDue("route-1", null, off))
        assertEquals("a new route starts over", LocationReport("route-2", null), locationReportDue("route-2", null, working))
    }

    @Test fun switchOffOnTheRouteShowsACardThatOpensTheSwitchAndGoesAwayWhenItIsOn() {
        allowed()
        shadowOf(locations).setLocationEnabled(false)
        onTheStreet()
        show()
        compose.onNodeWithTag("location-alert").assertIsDisplayed()
        inAlert("Sua localização está desligada").assertIsDisplayed()
        captureEvidence(compose, "work-20-location-switched-off-390")
        inAlert("Ligar localização").assertHeightIsAtLeast(48.dp).performClick()
        assertEquals("the button goes straight to the phone's location switch",
            Settings.ACTION_LOCATION_SOURCE_SETTINGS, shadowOf(app).nextStartedActivity.action)

        // "Agora não": the card over the route closes, the line on the route stays with the same button.
        compose.onNodeWithText("Agora não").assertHeightIsAtLeast(48.dp).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("location-alert").assertCountEquals(0)
        compose.onNodeWithTag("location-off").assertIsDisplayed()
        compose.onNodeWithText("A loja e o cliente não veem você no mapa.").assertIsDisplayed()
        captureEvidence(compose, "work-21-location-off-line-390")

        // Turned on in the settings: everything goes away by itself.
        shadowOf(locations).setLocationEnabled(true)
        compose.waitForIdle()
        compose.onAllNodesWithTag("location-off").assertCountEquals(0)
        compose.onAllNodesWithTag("location-alert").assertCountEquals(0)

        // Off again: the card comes back.
        shadowOf(locations).setLocationEnabled(false)
        compose.waitForIdle()
        compose.onNodeWithTag("location-alert").assertIsDisplayed()
    }

    @Test fun onTheWayBackTheSwitchOffIsSaidToo() {
        allowed()
        shadowOf(locations).setLocationEnabled(false)
        onTheStreet("RETURNING")
        show()
        compose.onNodeWithTag("location-alert").assertIsDisplayed()
        compose.onNodeWithText("Agora não").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("location-off").assertIsDisplayed()
    }

    @Test fun inLineTheSwitchIsNotTheCouriersProblem() {
        allowed()
        shadowOf(locations).setLocationEnabled(false)
        fake.home = fake.home.copy(shift = Shift("shift-1", "r-1", "Cozinha da Vila", "AVAILABLE", 2))
        show()
        compose.onNodeWithText("Você está na fila").assertIsDisplayed()
        compose.onAllNodesWithTag("location-alert").assertCountEquals(0)
    }

    @Test fun thePhoneRingsWithTheButtonThatTurnsTheLocationOn() {
        allowed()
        ShiftNotifications.createChannels(app)
        ShiftNotifications.locationProblem(app, LocationProblem.SWITCHED_OFF)
        val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val line = shadowOf(manager).getNotification(ShiftNotifications.LOCATION_OFF_ID)
        assertNotNull(line)
        assertEquals("Sua localização está desligada", line.extras.getString(NotificationCompat.EXTRA_TITLE))
        assertEquals("avisos_rpm", line.channelId)
        assertTrue("stays until the location is back", line.flags and android.app.Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals("Ligar localização", line.actions.single().title.toString())
        val opened = shadowOf(line.actions.single().actionIntent).savedIntent
        assertEquals(Settings.ACTION_LOCATION_SOURCE_SETTINGS, opened.action)

        ShiftNotifications.locationProblem(app, LocationProblem.NO_PERMISSION)
        val permission = shadowOf(manager).getNotification(ShiftNotifications.LOCATION_OFF_ID)
        assertEquals("O app está sem acesso à localização", permission.extras.getString(NotificationCompat.EXTRA_TITLE))
        assertNull("only the app can ask for the permission: the line opens it", permission.actions)
        ShiftNotifications.cancelLocationOff(app)
        assertNull(shadowOf(manager).getNotification(ShiftNotifications.LOCATION_OFF_ID))
    }
}
