package com.rpmdelivery.courier.update

import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.edit
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.net.toUri
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.shift.ShiftNotifications
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** One download per process: leaving the screen or turning the phone does not start it over. */
object AppUpdates {
    @Volatile private var instance: AppUpdate? = null

    fun get(context: Context): AppUpdate = instance ?: synchronized(this) {
        instance ?: context.applicationContext.let { app ->
            AppUpdate(GitHubReleases, BuildConfig.VERSION_NAME, File(app.cacheDir, "update"),
                valid = { Installer.isUpdate(app, it) },
                scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
                clock = SystemClock::elapsedRealtime)
        }.also { instance = it }
    }
}

/** Hands the downloaded APK to Android's own installer, which asks the courier and checks the signature. */
object Installer {
    private const val PREFS = "rpm_app"
    private const val KEY_IN_SHIFT = "updatedInShift"

    /** This same app, in a newer version. A cut or changed file does not even open. */
    fun isUpdate(context: Context, apk: File): Boolean {
        val info: PackageInfo = context.packageManager.run {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                getPackageArchiveInfo(apk.path, PackageManager.PackageInfoFlags.of(0))
            else @Suppress("DEPRECATION") getPackageArchiveInfo(apk.path, 0)
        } ?: return false
        return info.packageName == context.packageName && PackageInfoCompat.getLongVersionCode(info) > BuildConfig.VERSION_CODE
    }

    /** Android asks once whether RpmDelivery may install apps ("fontes desconhecidas"). */
    fun allowed(context: Context): Boolean = context.packageManager.canRequestPackageInstalls()

    fun permissionPage(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${context.packageName}".toUri())

    /**
     * Android closes the app to replace it. [inShift] is remembered so that [UpdatedReceiver] can call the
     * courier back: until the app opens again, the queue's alerts do not reach this phone.
     */
    fun open(context: Context, apk: File, inShift: Boolean): Boolean {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit(commit = true) { putBoolean(KEY_IN_SHIFT, inShift) }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.update", apk)
        return try {
            context.startActivity(Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) { false }
    }

    /** True once, when the app was replaced with a shift open. */
    internal fun takeInShift(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val inShift = prefs.getBoolean(KEY_IN_SHIFT, false)
        if (inShift) prefs.edit { remove(KEY_IN_SHIFT) }
        return inShift
    }
}

/** Runs in the new version, right after Android installs it. */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (Installer.takeInShift(context)) ShiftNotifications.updated(context)
    }
}
