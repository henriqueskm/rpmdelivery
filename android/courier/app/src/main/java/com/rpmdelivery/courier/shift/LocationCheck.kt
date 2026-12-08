package com.rpmdelivery.courier.shift

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.net.toUri
import com.rpmdelivery.courier.work.LocationProblem
import com.rpmdelivery.courier.work.locationProblem

/** Reads, on this phone, whether the route's GPS can work: the app's permission and the phone's location switch. */
object LocationCheck {
    fun permitted(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun enabled(context: Context): Boolean = runCatching {
        LocationManagerCompat.isLocationEnabled(context.getSystemService(Context.LOCATION_SERVICE) as LocationManager)
    }.getOrDefault(true)

    fun problem(context: Context): LocationProblem? = locationProblem(permitted(context), enabled(context))

    /** The phone's location page, where the switch is. Android has no one-tap panel for it without Google Play services. */
    fun switchIntent(): Intent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)

    /** The app's own page, for a permission refused with "não perguntar de novo". */
    fun appSettingsIntent(context: Context): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri())

    /**
     * Calls [onChange] whenever the phone's location switch moves (Android's own broadcast, which no other app
     * can send). The caller reads the state again; nothing in the broadcast is trusted. Returns the way to stop.
     */
    fun watch(context: Context, onChange: () -> Unit): () -> Unit {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = onChange()
        }
        val filter = IntentFilter(LocationManager.PROVIDERS_CHANGED_ACTION).apply { addAction(LocationManager.MODE_CHANGED_ACTION) }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        return { runCatching { context.unregisterReceiver(receiver) } }
    }
}
