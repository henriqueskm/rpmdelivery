package com.rpmdelivery.courier.shift

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Looper
import androidx.core.content.ContextCompat
import com.rpmdelivery.courier.work.GpsPoint
import java.time.Instant
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Where the phone is at the moment of a swipe, for the distance check. During the route the shift
 * service keeps GPS on, so the last reading is seconds old; nothing new is requested here.
 * Returns null without permission, without a reading from the last 2 minutes, or with a fake one.
 */
object CurrentPosition {
    private const val MAX_AGE_MS = 120_000L

    fun read(context: Context, now: Long = System.currentTimeMillis()): GpsPoint? {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
        val manager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val latest = try {
            listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .mapNotNull { provider -> runCatching { manager.getLastKnownLocation(provider) }.getOrNull() }
                .filter { !it.isFake() && now - it.time in 0..MAX_AGE_MS }
                .maxByOrNull { it.time }
        } catch (_: SecurityException) { null } ?: return null
        return latest.toPoint()
    }

    /**
     * For "Cheguei": the server refuses the swipe without the phone's position. A recent reading good enough
     * for the use ([goodEnough] meters of accuracy; 100 for the distance check) is used as is; otherwise the GPS and the network are
     * asked for one now, up to [timeoutMs]. Null without permission, with location off or without an answer.
     */
    suspend fun fresh(context: Context, timeoutMs: Long = 10_000L, goodEnough: Double = 100.0): GpsPoint? {
        // Unknown accuracy counts as good, as on the server (coalesce(accuracy, 0)) and in atStore.
        read(context)?.takeIf { (it.accuracy ?: 0.0) <= goodEnough }?.let { return it }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
        val manager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { manager.isProviderEnabled(it) }.getOrDefault(false) }
        if (providers.isEmpty()) return null
        // The first real reading wins; a rough one is kept in case nothing better comes in time.
        var rough: GpsPoint? = null
        val best = withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { continuation ->
                val listener = object : LocationListener {
                    override fun onLocationChanged(location: Location) {
                        if (location.isFake() || !continuation.isActive) return
                        val point = location.toPoint()
                        if ((point.accuracy ?: 0.0) <= goodEnough) {
                            manager.removeUpdates(this)
                            continuation.resume(point)
                        } else if (rough == null || (point.accuracy ?: Double.MAX_VALUE) < (rough!!.accuracy ?: Double.MAX_VALUE)) rough = point
                    }
                    override fun onProviderEnabled(provider: String) = Unit
                    override fun onProviderDisabled(provider: String) = Unit
                    @Deprecated("Required before Android 11")
                    @Suppress("OVERRIDE_DEPRECATION")
                    override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
                }
                try {
                    for (provider in providers) manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
                } catch (_: SecurityException) { continuation.resume(null); return@suspendCancellableCoroutine }
                continuation.invokeOnCancellation { manager.removeUpdates(listener) }
            }
        }
        return best ?: rough
    }
}

/** Readings from "fake GPS" apps never reach the store, the customer's map or a distance check. */
fun Location.isFake(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) isMock
    else @Suppress("DEPRECATION") isFromMockProvider

fun Location.toPoint(): GpsPoint = GpsPoint(latitude, longitude,
    if (hasAccuracy()) accuracy.toDouble() else null, Instant.ofEpochMilli(time).toString())
