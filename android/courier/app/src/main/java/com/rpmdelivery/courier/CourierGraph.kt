package com.rpmdelivery.courier

import android.content.Context
import androidx.core.content.edit
import com.rpmdelivery.courier.auth.AuthCopy
import com.rpmdelivery.courier.auth.AuthProblem
import com.rpmdelivery.courier.auth.CourierAuthRepository
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.auth.ProtectedStorage
import com.rpmdelivery.courier.auth.SupabaseCourierAuth
import com.rpmdelivery.courier.auth.courierClient
import com.rpmdelivery.courier.work.CourierWorkRepository
import com.rpmdelivery.courier.work.DeliveryOutbox
import com.rpmdelivery.courier.work.DiskMapFiles
import com.rpmdelivery.courier.work.MapFiles
import com.rpmdelivery.courier.work.PendingStorage
import com.rpmdelivery.courier.work.SupabaseCourierWork
import com.rpmdelivery.courier.work.UnconfiguredWork
import kotlinx.coroutines.sync.Mutex
import java.io.File

/**
 * One Supabase client and session per process, shared by the screens and the shift service:
 * the service keeps running with the screen off and must use the same signed-in session.
 */
class CourierGraph private constructor(context: Context) {
    private val configured = BuildConfig.SUPABASE_URL.isNotBlank() && BuildConfig.SUPABASE_PUBLISHABLE_KEY.isNotBlank()
    private val client = if (configured)
        courierClient(BuildConfig.SUPABASE_URL, BuildConfig.SUPABASE_PUBLISHABLE_KEY, ProtectedStorage(context)) else null
    // One session, one gate: sign-in, screens and service never refresh the session at the same time.
    private val gate = Mutex()
    val auth: CourierAuthRepository = client?.let { SupabaseCourierAuth(it, gate) } ?: UnconfiguredAuth()
    val work: CourierWorkRepository = client?.let {
        SupabaseCourierWork(it, gate, BuildConfig.SUPABASE_URL, BuildConfig.SUPABASE_PUBLISHABLE_KEY)
    } ?: UnconfiguredWork()
    /** "Entregue" swiped with no signal: kept on the phone (no backup, see backup_rules) until it goes. */
    val outbox = DeliveryOutbox(PrefsPendingStorage(context))
    /** The still maps of the route in progress: in the cache folder, deleted when the route ends. */
    val mapFiles: MapFiles = DiskMapFiles(File(context.cacheDir, "route-maps"))

    companion object {
        @Volatile private var instance: CourierGraph? = null
        fun get(context: Context): CourierGraph = instance ?: synchronized(this) {
            instance ?: CourierGraph(context.applicationContext).also { instance = it }
        }
    }
}

/** Unconfigured APKs cannot accidentally connect to any hosted project. */
private class UnconfiguredAuth : CourierAuthRepository {
    override suspend fun restore(): CourierRegistration? = null
    override suspend fun login(email: String, password: String): CourierRegistration = throw AuthProblem(AuthCopy.CONFIG)
    override suspend fun signup(name: String, email: String, password: String): CourierRegistration? = throw AuthProblem(AuthCopy.CONFIG)
    override suspend fun confirm(callback: String): CourierRegistration = throw AuthProblem(AuthCopy.CONFIG)
    override suspend fun profile(): CourierRegistration = throw AuthProblem(AuthCopy.CONFIG)
    override suspend fun complete(input: CourierRegistration): CourierRegistration = throw AuthProblem(AuthCopy.CONFIG)
    override suspend fun logout() = true
    override suspend fun close() = Unit
}

/** The waiting deliveries in the app's own preferences: they survive the app being closed, never a reinstall. */
private class PrefsPendingStorage(context: Context) : PendingStorage {
    private val prefs = context.getSharedPreferences("rpm_deliveries", Context.MODE_PRIVATE)
    override fun read(): String? = prefs.getString(KEY, null)
    // Written at once: the phone may be switched off right after the swipe.
    override fun write(value: String?) = prefs.edit(commit = true) { if (value == null) remove(KEY) else putString(KEY, value) }
    private companion object { const val KEY = "pending" }
}
