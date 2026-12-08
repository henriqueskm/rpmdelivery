package com.rpmdelivery.courier.shift

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.work.CourierHome
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.LocationProblem
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.Store
import com.rpmdelivery.courier.work.StoreContact
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The shift service: its notification channels, and the foreground line while waiting (no location read). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ShiftServiceTest {
    @Test fun createsTheShiftAndAlertChannelsInAnyBuild() {
        val controller = Robolectric.buildService(ShiftService::class.java).create()
        val manager = RuntimeEnvironment.getApplication().getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        assertNotNull(manager.getNotificationChannel("turno"))
        val alerts = manager.getNotificationChannel("avisos_rpm")
        assertNotNull(alerts)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, alerts.importance)
        controller.destroy()
    }

    @Test fun alertsRingWithRpmDeliverysOwnSoundAndTheOldChannelGoes() {
        val app = RuntimeEnvironment.getApplication()
        val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // A phone that had 1.0.2: the old channel with the phone's default sound.
        manager.createNotificationChannel(android.app.NotificationChannel("avisos", "Avisos da loja", NotificationManager.IMPORTANCE_HIGH))
        ShiftNotifications.createChannels(app)
        val alerts = manager.getNotificationChannel("avisos_rpm")
        assertEquals(ShiftNotifications.alertSound(app), alerts.sound)
        assertTrue("the sound is the app's own file", alerts.sound.toString().endsWith("/${com.rpmdelivery.courier.R.raw.rpm_aviso}"))
        assertEquals(android.media.AudioAttributes.USAGE_NOTIFICATION, alerts.audioAttributes.usage)
        assertNull("the old channel is gone", manager.getNotificationChannel("avisos"))
    }

    /**
     * Unconfigured APK only (as in CI). A build with android/courier/auth.local.properties filled reaches
     * the real project: with no session saved, the first read ends the shift and removes the line at once,
     * which is right for a signed-out phone but not what this test looks at. There it is skipped.
     */
    @Test fun startsInTheForegroundWithTheShiftLineAndStopsCleanly() {
        assumeTrue("needs an APK without a project (auth.local.properties empty)",
            BuildConfig.SUPABASE_URL.isBlank() || BuildConfig.SUPABASE_PUBLISHABLE_KEY.isBlank())
        val controller = Robolectric.buildService(ShiftService::class.java).create().startCommand(0, 1)
        val service = controller.get()
        val notification = shadowOf(service).lastForegroundNotification
        assertNotNull("the shift line is shown at once", notification)
        assertEquals("Em turno", notification!!.extras.getString(NotificationCompat.EXTRA_TITLE))
        controller.destroy()
    }

    @Test fun ongoingLineFollowsTheShiftWithoutCustomerData() {
        val store = Store("r-1", "Cozinha da Vila", "ACTIVE")
        fun home(status: String, position: Int? = null, route: CourierRoute? = null) =
            CourierHome(listOf(store), Shift("s-1", "r-1", "Cozinha da Vila", status, position), route)
        fun route(status: String, released: Boolean = true) =
            CourierRoute("route-1", status, 1, null, released, StoreContact("Cozinha da Vila", null, null, null, null), emptyList())
        assertEquals("Aguardando a loja aprovar seu turno", ShiftNotifications.ongoingText(home("PENDING"), false))
        assertEquals("2º da fila", ShiftNotifications.ongoingText(home("AVAILABLE", 2), false))
        assertEquals("A loja está montando sua rota", ShiftNotifications.ongoingText(home("AVAILABLE", route = route("PREPARING", false)), false))
        assertEquals("Rota pronta para retirada", ShiftNotifications.ongoingText(home("AVAILABLE", route = route("PREPARING")), false))
        assertEquals("Rota em andamento · localização ativa", ShiftNotifications.ongoingText(home("ON_ROUTE", route = route("ON_ROUTE")), true))
        assertEquals("Voltando para a loja · abra o app para ligar a localização",
            ShiftNotifications.ongoingText(home("RETURNING", route = route("RETURNING")), false))
        assertEquals("Rota em andamento · abra o app para ligar a localização",
            ShiftNotifications.ongoingText(home("ON_ROUTE", route = route("ON_ROUTE")), false))
        // The phone's location switch off (phone test 2026-12-08): the line says exactly that.
        assertEquals("Rota em andamento · localização desligada",
            ShiftNotifications.ongoingText(home("ON_ROUTE", route = route("ON_ROUTE")), true, LocationProblem.SWITCHED_OFF))
        assertEquals("Voltando para a loja · sem acesso à localização",
            ShiftNotifications.ongoingText(home("RETURNING", route = route("RETURNING")), false, LocationProblem.NO_PERMISSION))
    }

    /**
     * Phone test 2026-12-03: the route started with a weak connection, the service learned of it in the
     * background, Android refused the location and no point ever left the phone. Now the app on screen
     * names the route and the service starts the GPS right then, in the foreground with the location type.
     */
    @Test fun theAppOnScreenStartsTheRouteGpsAtOnce() {
        // As above: a configured build ends the shift on its first read (no session saved).
        assumeTrue("needs an APK without a project (auth.local.properties empty)",
            BuildConfig.SUPABASE_URL.isBlank() || BuildConfig.SUPABASE_PUBLISHABLE_KEY.isBlank())
        val app = RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION)
        val locations = app.getSystemService(Context.LOCATION_SERVICE) as android.location.LocationManager
        shadowOf(locations).setProviderEnabled(android.location.LocationManager.GPS_PROVIDER, true)
        val intent = android.content.Intent(app, ShiftService::class.java).putExtra(ShiftService.EXTRA_ROUTE, "route-1")
        val controller = Robolectric.buildService(ShiftService::class.java, intent).create().startCommand(0, 1)
        val service = controller.get()
        assertEquals(android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION, service.foregroundServiceType)
        assertTrue("the GPS listens for the route",
            shadowOf(locations).getLocationRequests(android.location.LocationManager.GPS_PROVIDER).isNotEmpty())
        controller.destroy()
    }

    /**
     * Phone test 2026-12-08: the route ran with the phone's location off. Before 1.0.15 only the providers on at
     * that moment were asked, so turning it on afterwards brought nothing until the next route. Now the GPS is
     * asked even while off, and Android resumes it by itself when the courier turns the location on.
     */
    @Test fun theRouteGpsIsAskedEvenWithTheLocationOffSoItResumesWhenTurnedOn() {
        assumeTrue("needs an APK without a project (auth.local.properties empty)",
            BuildConfig.SUPABASE_URL.isBlank() || BuildConfig.SUPABASE_PUBLISHABLE_KEY.isBlank())
        val app = RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION)
        val locations = app.getSystemService(Context.LOCATION_SERVICE) as android.location.LocationManager
        shadowOf(locations).setLocationEnabled(false)
        assertFalse(locations.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER))
        val intent = android.content.Intent(app, ShiftService::class.java).putExtra(ShiftService.EXTRA_ROUTE, "route-1")
        val controller = Robolectric.buildService(ShiftService::class.java, intent).create().startCommand(0, 1)
        assertTrue("the GPS is asked although it is off",
            shadowOf(locations).getLocationRequests(android.location.LocationManager.GPS_PROVIDER).isNotEmpty())
        controller.destroy()
    }
}
