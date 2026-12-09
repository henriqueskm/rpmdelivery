package com.rpmdelivery.courier.shift

import android.Manifest
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.RequiresPermission
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.rpmdelivery.courier.CourierGraph
import com.rpmdelivery.courier.work.CourierHome
import com.rpmdelivery.courier.work.CourierWorkRepository
import com.rpmdelivery.courier.work.LiveNudges
import com.rpmdelivery.courier.work.LiveSignals
import com.rpmdelivery.courier.work.LocationProblem
import com.rpmdelivery.courier.work.LocationReport
import com.rpmdelivery.courier.work.locationReportDue
import com.rpmdelivery.courier.work.locationReminderDue
import com.rpmdelivery.courier.work.LocationBuffer
import com.rpmdelivery.courier.work.ShiftAlert
import com.rpmdelivery.courier.work.WorkProblem
import com.rpmdelivery.courier.work.ArrivalTarget
import com.rpmdelivery.courier.work.alertsBetween
import com.rpmdelivery.courier.work.ChatPresence
import com.rpmdelivery.courier.work.chatAlert
import com.rpmdelivery.courier.work.customerChatAlert
import com.rpmdelivery.courier.work.Motion
import com.rpmdelivery.courier.work.arrivalTarget
import com.rpmdelivery.courier.work.atStore
import com.rpmdelivery.courier.work.awaitingPickup
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Runs while the courier has an open shift, so the phone can stay in the pocket.
 * - Waiting: reads the shift every 30 s and rings when approved, first in line, or the pickup is released.
 * - On the route (ON_ROUTE and RETURNING only): also shares GPS every 15 s with the store and the next customer.
 * - Approved but not at the store yet ("a caminho"): reads GPS on the phone only, and tells the server once the
 *   phone is within 100 m of the store, which puts the courier in line. Nothing is shared on the way.
 * It stops when the shift ends, the session expires or the courier signs out. No location is read in line.
 */
class ShiftService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var repository: CourierWorkRepository
    private lateinit var outbox: com.rpmdelivery.courier.work.DeliveryOutbox
    private val buffer = LocationBuffer()
    /** The last route reading, for the speed when the GPS does not give one. */
    private var lastFix: Location? = null
    private var loop: Job? = null
    /** Realtime while the shift is open: the read follows the store's change at once. */
    private var live: LiveSignals? = null
    private var last: CourierHome? = null
    private var trackingRoute: String? = null
    /** The route whose GPS Android refused (app in the background): the courier was told once to open the app. */
    private var locationOff: String? = null
    /** The route on the street (ON_ROUTE or RETURNING): the only time the phone's location switch matters. */
    private var streetRoute: String? = null
    private val onStreet get() = streetRoute != null
    /** What the store last heard about the location ("Sem GPS" on its panel), and the call telling it. */
    private var locationTold: LocationReport? = null
    private var telling: Job? = null
    /** What is wrong with the location right now, on the street; null when it works or off the street. */
    private var problem: LocationProblem? = null
    /** The problem the phone last rang about, and when: it rings again every two minutes while it lasts. */
    private var problemRung: LocationProblem? = null
    private var problemRungAt = 0L
    private var stopWatching: (() -> Unit)? = null
    /** On the way to the store of an approved shift: where to arrive. */
    private var approaching: ArrivalTarget? = null
    private var arrival: Job? = null
    private var lastArrivalTry = 0L
    /** Asks for a reading now and every [STILL_CHECK_MS]: a phone standing still at the store never moves 10 m. */
    private var stillCheck: Job? = null
    private val locating get() = trackingRoute != null || approaching != null
    private var dispatch: Job? = null
    private var lastDispatch = 0L
    /** First in line or route being assembled: ask every 10 s and keep the processor awake. */
    private var urgent = false
    private var wakeLock: PowerManager.WakeLock? = null

    /**
     * Android stops the processor when the screen is off (deep sleep), stretching "every 10 s" into
     * minutes. Only while a pickup is about to be released, a partial wake lock keeps it running (the
     * screen stays off). It renews on every read and lapses by itself if reads stop.
     */
    private fun stayAwake(on: Boolean) {
        if (on) {
            val lock = wakeLock ?: (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RpmDelivery:pickup").also {
                    it.setReferenceCounted(false); wakeLock = it
                }
            lock.acquire(WAKE_LOCK_MS)
        } else {
            wakeLock?.takeIf { it.isHeld }?.release()
            wakeLock = null
        }
    }

    // Every method spelled out: before Android 11 the provider callbacks have no default body.
    private val listener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            if (location.isFake()) return
            buffer.add(location.toPoint())
            // Riding or stopped: the customer conversation only takes typing with the motorcycle stopped.
            val previous = lastFix
            Motion.record(when {
                location.hasSpeed() -> location.speed
                previous != null && location.time > previous.time -> location.distanceTo(previous) / ((location.time - previous.time) / 1000f)
                else -> 0f
            })
            lastFix = location
        }
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
        @Deprecated("Required before Android 11")
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
    }

    /** On the way: readings stay on the phone; only the arrival goes to the server. */
    private val approachListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            if (location.isFake()) return
            val target = approaching ?: return
            val point = location.toPoint()
            if (atStore(point, target)) arrive(point)
        }
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
        @Deprecated("Required before Android 11")
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        repository = CourierGraph.get(this).work
        outbox = CourierGraph.get(this).outbox
        ShiftNotifications.createChannels(this)
        // The courier turns the location switch off (or on) with the app in the pocket: react at once,
        // not at the next read.
        stopWatching = LocationCheck.watch(this) { checkLocation(); last?.let(::refreshOngoing) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Android requires the foreground notification right away.
        promote(tracking = locating)
        // The app is visible now: the only moment Android lets the location start on the way to the store.
        last?.let(::arrivalTarget)?.let { if (approaching == null) startApproach(it) }
        // ...and on the route: the app names the route it shows (track), or the service knows it already.
        val street = intent?.getStringExtra(EXTRA_ROUTE)
            ?: last?.route?.takeIf { it.status == "ON_ROUTE" || it.status == "RETURNING" }?.routeId
        if (street != null && trackingRoute != street) startTracking(street)
        if (loop?.isActive != true) loop = scope.launch {
            while (isActive) {
                val seen = LiveNudges.count.value
                tick()
                // The live signal (the store approved, released the pickup...) cuts the wait short.
                LiveNudges.await(seen, when {
                    trackingRoute != null -> TRACKING_MS
                    urgent -> URGENT_MS
                    else -> WAITING_MS
                })
            }
        }
        if (live == null) live = repository.liveEndpoint?.let { endpoint ->
            LiveSignals(endpoint, repository::liveAccess, LiveNudges::nudge, scope).also { it.start() }
        }
        // After the process dies, the app starts it again when opened with an open shift.
        return START_NOT_STICKY
    }

    private suspend fun tick() {
        // "Entregue" swiped with no signal: with the phone in the pocket it still goes as soon as the internet is back.
        if (outbox.pending.value.isNotEmpty()) outbox.flush(repository).forEach { notifyCustomers(it, rightAway = true) }
        val home = try {
            val read = repository.home()
            // Phone in the pocket while the store decides the last occurrence: past its deadline the
            // server sends the route back, so the courier is told to return without opening the app.
            if (read.route?.let { it.status == "ON_ROUTE" && it.nextDeliveryId == null } == true) {
                repository.settleRoute(read.route.routeId)
                repository.home()
            } else read
        }
        catch (error: CancellationException) { throw error }
        catch (error: WorkProblem) {
            if (error.expired) { ShiftNotifications.sessionEnded(this); finish() }
            return // No connection: try again on the next tick, keeping the GPS buffer.
        } catch (_: Exception) { return }

        alertsBetween(last, home).forEach {
            ShiftNotifications.alert(this, it, home)
            if (it == ShiftAlert.PICKUP_RELEASED) PickupWake.openNow(this)
        }
        // A new message from the store rings, unless the conversation is on screen; once seen, it goes.
        val message = chatAlert(last, home)
        if (message != null && !ChatPresence.open)
            ShiftNotifications.chat(this, home.shift?.restaurantName.orEmpty(), message.lastBody.orEmpty(), message.unread)
        if ((home.chat?.unread ?: 0) == 0) ShiftNotifications.cancelChat(this)
        // A customer wrote from the tracking page: same ring, with their name.
        val fromCustomer = customerChatAlert(last, home)
        if (fromCustomer != null && !ChatPresence.open) ShiftNotifications.customerChat(this, fromCustomer.deliveryId,
            home.route?.stops?.find { it.deliveryId == fromCustomer.deliveryId }?.customerName.orEmpty(),
            fromCustomer.lastBody.orEmpty(), fromCustomer.unread)
        if (home.customerChats.none { it.unread > 0 }) ShiftNotifications.cancelCustomerChat(this)
        last = home
        urgent = awaitingPickup(home)
        stayAwake(urgent)
        if (home.shift == null) { send(); finish(); return }

        val target = arrivalTarget(home)
        if (target != null && approaching?.shiftId != target.shiftId) startApproach(target)
        if (target == null && approaching != null) stopApproach()

        val route = home.route?.takeIf { it.status == "ON_ROUTE" || it.status == "RETURNING" }
        // The app may be in the background (maps app open): the service keeps the bubble in step.
        RouteBubble.setRoute(this, route != null)
        if (route != null && trackingRoute != route.routeId) startTracking(route.routeId)
        if (route == null && trackingRoute != null) { send(); stopTracking() }
        if (route == null && locationOff != null) { locationOff = null; ShiftNotifications.cancelLocationOff(this) }
        streetRoute = route?.routeId
        checkLocation()
        send()
        if (route?.status == "ON_ROUTE") notifyCustomers(route.routeId)
        refreshOngoing(home)
    }

    /**
     * The GPS just sent may have put the courier near the next customer, which queues "está chegando" on
     * the server; the dispatch sends it (and anything else waiting). At most every 30 s, off the loop:
     * a slow or missing function never delays the next GPS batch.
     */
    private fun notifyCustomers(routeId: String, rightAway: Boolean = false) {
        val now = System.currentTimeMillis()
        if (dispatch?.isActive == true || (!rightAway && now - lastDispatch < DISPATCH_MS)) return
        lastDispatch = now
        dispatch = scope.launch {
            try { repository.notifyCustomers(routeId) }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) { /* Nothing to do: the next one picks up what is left. */ }
        }
    }

    /** Sends what the buffer holds, at most 100 points per call, while the route is in progress. */
    private suspend fun send() {
        val routeId = trackingRoute ?: return
        while (buffer.size > 0) {
            val batch = buffer.batch()
            try {
                repository.recordLocations(routeId, batch)
                buffer.drop(batch.size)
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                // The route ended or the points were refused: they will never be accepted, drop them.
                if (error.code == "RPM_ROUTE_STATE" || error.code == "RPM_LOCATION_FIELDS" || error.code == "RPM_ROUTE_NOT_FOUND") buffer.drop(batch.size)
                return
            } catch (_: Exception) { return }
        }
    }

    /**
     * Starts sharing the GPS of [routeId]. Android only allows it while the app is on screen (or the
     * service already holds the location type), so from the background it may be refused: then nothing is
     * marked as tracking, the next read tries again, the app tries again each time it shows, and the
     * courier is told once to open the app. A lost connection afterwards never stops it: the points wait
     * in the buffer and go when the internet comes back.
     */
    private fun startTracking(routeId: String) {
        stopTracking()
        // Precise or approximate: the network provider still gives the customer a moving point.
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            locationRefused(routeId); return
        }
        if (!promote(tracking = true)) { locationRefused(routeId); return }
        val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            listen(manager, listener)
            trackingRoute = routeId
            if (locationOff != null) { locationOff = null; ShiftNotifications.cancelLocationOff(this) }
            last?.let(::refreshOngoing)
        } catch (_: SecurityException) { promote(tracking = false); locationRefused(routeId) }
    }

    /**
     * On the street, the phone's location switch off or the permission gone: the store and the customer stop
     * seeing the courier. Rings at once and every two minutes while it lasts (the app on screen shows a card
     * that insists too); the line goes away by itself when the location is back.
     */
    private fun checkLocation() {
        problem = if (onStreet) LocationCheck.problem(this) else null
        tellStore()
        val now = problem
        if (now == null) {
            if (problemRung != null) {
                problemRung = null
                // Also lets "não ligou" ring again if Android still refuses the GPS afterwards.
                locationOff = null
                ShiftNotifications.cancelLocationOff(this)
            }
            return
        }
        val at = SystemClock.elapsedRealtime()
        if (locationReminderDue(now, problemRung, problemRungAt, at)) {
            ShiftNotifications.locationProblem(this, now)
            problemRung = now
            problemRungAt = at
        }
    }

    /**
     * Asks every provider the phone has, on or off: a provider turned off later (or already off) resumes by
     * itself when the courier turns the location back on. Before 1.0.15 only the providers on at that moment
     * were asked, so a route started with the location off sent no point until the next route.
     */
    @RequiresPermission(anyOf = [Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION])
    private fun listen(manager: LocationManager, listener: LocationListener) {
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            if (provider !in manager.allProviders) continue
            try { manager.requestLocationUpdates(provider, POINT_MS, POINT_METERS, listener, Looper.getMainLooper()) }
            catch (_: IllegalArgumentException) { /* Not on this phone. */ }
        }
    }

    /**
     * The store sees "Sem GPS · 5 min" on its panel while the location is off on the street (the panel cannot
     * tell it from the points: they only come after moving 10 m). Sent when it changes; a call that fails for
     * the connection goes again on the next read (every 15 s on the route) or the next move of the switch.
     */
    private fun tellStore() {
        val due = locationReportDue(streetRoute, problem, locationTold) ?: return
        if (telling?.isActive == true) return
        telling = scope.launch {
            try {
                repository.reportLocationState(due.routeId, due.problem)
                locationTold = due
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                // Refused (route gone, server without the command yet): asking again would only fail again.
                if (!error.network && error.code != WorkProblem.EXPIRED) locationTold = due
            } catch (_: Exception) { /* Try again on the next read. */ }
        }
    }

    private fun locationRefused(routeId: String) {
        if (locationOff == routeId) return
        locationOff = routeId
        ShiftNotifications.locationOff(this)
    }

    private fun stopTracking() {
        if (trackingRoute == null) return
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(listener)
        trackingRoute = null
        buffer.clear()
        promote(tracking = locating)
    }

    private fun startApproach(target: ArrivalTarget) {
        stopApproach()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        approaching = target
        // Refused with the app in the background (Android 14+): the next time the app shows, it starts.
        if (!promote(tracking = true)) { approaching = null; return }
        val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            listen(manager, approachListener)
        } catch (_: SecurityException) { approaching = null; promote(tracking = locating); return }
        // Already at the store when the shift is approved (the courier asked for it from the counter): the
        // updates above only come when the phone moves, so ask for a reading now and then again, standing still.
        stillCheck?.cancel()
        stillCheck = scope.launch {
            while (isActive) {
                val wanted = approaching ?: break
                val point = CurrentPosition.fresh(this@ShiftService, goodEnough = 50.0)
                if (point != null && approaching == wanted && atStore(point, wanted)) arrive(point)
                delay(STILL_CHECK_MS)
            }
        }
    }

    private fun stopApproach() {
        if (approaching == null) return
        stillCheck?.cancel(); stillCheck = null
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(approachListener)
        approaching = null
        arrival?.cancel(); arrival = null
        promote(tracking = locating)
    }

    /** At the store: the server checks the same rule and puts the courier in line. At most every 20 s. */
    private fun arrive(point: com.rpmdelivery.courier.work.GpsPoint) {
        val now = System.currentTimeMillis()
        if (arrival?.isActive == true || now - lastArrivalTry < ARRIVAL_RETRY_MS) return
        lastArrivalTry = now
        arrival = scope.launch {
            try {
                repository.arriveForShift(point, auto = true)
                stopApproach()
                tick() // In line now: the notification and the "chegada registrada" sound right away.
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { /* Not there yet for the server, or no connection: the next reading tries again. */ }
        }
    }

    /**
     * Foreground with the type the moment needs: location only while sharing it. True only when it got
     * what was asked: a location refused here still leaves the service in the foreground for the alerts,
     * but answers false, so the route is not taken as tracked (before 1.0.10 it answered true and the GPS
     * stayed silent until the app was closed and opened again).
     */
    private fun promote(tracking: Boolean): Boolean {
        val type = when {
            tracking && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            else -> 0
        }
        return try {
            ServiceCompat.startForeground(this, ShiftNotifications.ONGOING_ID,
                ShiftNotifications.ongoing(this, last, tracking, problem), type)
            true
        } catch (_: RuntimeException) {
            // Android refused the location type (permission revoked, app in the background): keep the alerts.
            if (tracking) promote(tracking = false)
            false
        }
    }

    private fun refreshOngoing(home: CourierHome) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(this).notify(ShiftNotifications.ONGOING_ID,
            ShiftNotifications.ongoing(this, home, trackingRoute != null, problem))
    }

    private fun finish() {
        loop?.cancel(); loop = null
        live?.stop(); live = null
        stayAwake(false)
        stopApproach()
        if (trackingRoute != null) {
            (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(listener)
            trackingRoute = null
        }
        buffer.clear()
        if (locationOff != null || problemRung != null) {
            locationOff = null; problemRung = null; ShiftNotifications.cancelLocationOff(this)
        }
        streetRoute = null; problem = null
        telling?.cancel(); telling = null; locationTold = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        stopWatching?.invoke(); stopWatching = null
        // The ongoing "localização desligada" line never outlives the service.
        if (problemRung != null) ShiftNotifications.cancelLocationOff(this)
        live?.stop(); live = null
        stayAwake(false)
        RouteBubble.setRoute(this, false)
        if (trackingRoute != null) (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(listener)
        if (approaching != null) (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(approachListener)
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val WAITING_MS = 30_000L
        private const val TRACKING_MS = 15_000L
        private const val POINT_MS = 5_000L
        private const val POINT_METERS = 10f
        private const val DISPATCH_MS = 30_000L
        private const val URGENT_MS = 10_000L
        private const val ARRIVAL_RETRY_MS = 20_000L
        private const val STILL_CHECK_MS = 20_000L
        /** Renewed on every read; if reads stop (no network, crash), the processor sleeps again after this. */
        private const val WAKE_LOCK_MS = 2 * 60_000L

        const val EXTRA_ROUTE = "routeId"

        /** Called by the app while it is visible, which Android requires to start a foreground service. */
        fun start(context: Context) {
            try { ContextCompat.startForegroundService(context, Intent(context, ShiftService::class.java)) }
            catch (_: IllegalStateException) { /* Not allowed right now; the next visible moment starts it. */ }
        }

        /** The app is on screen with [routeId] on the street: the GPS starts now if it is not on yet. */
        fun track(context: Context, routeId: String) {
            try { ContextCompat.startForegroundService(context, Intent(context, ShiftService::class.java).putExtra(EXTRA_ROUTE, routeId)) }
            catch (_: IllegalStateException) { /* Not allowed right now; the next visible moment tries again. */ }
        }
        /** Sign-out or a shift ended on screen: stop at once, without waiting for the next read. */
        fun stop(context: Context) {
            context.stopService(Intent(context, ShiftService::class.java))
        }
    }
}
