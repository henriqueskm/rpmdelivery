package com.rpmdelivery.courier.update

import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Where the published versions are, and how one gets to this phone. */
interface UpdateSource {
    /** The version couriers should have ("1.0.19"), or null when the answer is not a courier release. */
    suspend fun latest(): String?
    /** Downloads the APK of [version] into [to], telling how much came and the total (0 when unknown). */
    suspend fun download(version: String, to: File, progress: (Long, Long) -> Unit)
}

sealed interface UpdateState {
    /** Up to date, or not known yet: nothing to show. */
    data object None : UpdateState
    data class Available(val version: String) : UpdateState
    /** [percent] is null until the size is known. */
    data class Downloading(val version: String, val percent: Int?) : UpdateState
    data class Ready(val version: String, val apk: File) : UpdateState
    data class Failed(val version: String) : UpdateState
}

/**
 * Finds out that a newer version was published and downloads it when the courier asks. Android shows its own
 * confirmation and refuses an APK signed with another key; [valid] refuses a broken or foreign file before that.
 */
class AppUpdate(
    private val source: UpdateSource,
    private val current: String,
    private val dir: File,
    private val valid: (File) -> Boolean,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
) {
    private val mutable = MutableStateFlow<UpdateState>(UpdateState.None)
    val state: StateFlow<UpdateState> = mutable.asStateFlow()
    private var checking: Job? = null
    private var downloading: Job? = null
    private var checkedAt: Long? = null

    /** Each time the app shows; asks the server at most once an hour. Without internet it stays quiet. */
    fun check() {
        val now = clock()
        if (checking?.isActive == true || downloading?.isActive == true) return
        if (checkedAt?.let { now - it < CHECK_EVERY_MS } == true) return
        checking = scope.launch {
            val latest = try { source.latest() }
            catch (error: CancellationException) { throw error }
            catch (_: IOException) { return@launch }
            checkedAt = now
            if (latest == null || !isNewer(latest, current)) { dir.deleteRecursively(); mutable.value = UpdateState.None; return@launch }
            val apk = apk(latest)
            mutable.value = when {
                // Downloaded before the app was closed (Android may close it when the courier allows the install).
                apk.exists() && valid(apk) -> UpdateState.Ready(latest, apk)
                else -> UpdateState.Available(latest)
            }
        }
    }

    fun download() {
        val version = when (val now = mutable.value) {
            is UpdateState.Available -> now.version
            is UpdateState.Failed -> now.version
            else -> return
        }
        mutable.value = UpdateState.Downloading(version, null)
        downloading = scope.launch {
            // Under another name until it is whole: a half download is never offered to install.
            val part = File(dir, "download.part")
            mutable.value = try {
                dir.deleteRecursively()
                if (!dir.mkdirs()) throw IOException("No room for the update")
                source.download(version, part) { done, total ->
                    val percent = if (total > 0) (done * 100 / total).toInt().coerceIn(0, 100) else null
                    mutable.value = UpdateState.Downloading(version, percent)
                }
                val apk = apk(version)
                if (valid(part) && part.renameTo(apk)) UpdateState.Ready(version, apk) else failed(version)
            } catch (error: CancellationException) { throw error }
            catch (_: IOException) { failed(version) }
        }
    }

    /** Android could not open the installer: the courier can still download it in the browser. */
    fun installerFailed() {
        (mutable.value as? UpdateState.Ready)?.let { mutable.value = failed(it.version) }
    }

    private fun failed(version: String): UpdateState { dir.deleteRecursively(); return UpdateState.Failed(version) }
    private fun apk(version: String) = File(dir, "RpmDelivery-Motoboy-$version.apk")

    companion object {
        const val CHECK_EVERY_MS = 60 * 60_000L
    }
}

private val VERSION = Regex("""\d+(\.\d+){1,3}""")

/** "motoboy-v1.0.19" inside a release address; anything else (another product's release, an error page) is null. */
fun releaseVersion(address: String?): String? =
    address?.substringAfter("/releases/download/motoboy-v", "")?.substringBefore('/')?.takeIf(VERSION::matches)

/** Number by number: 1.0.10 is newer than 1.0.9. A suffix ("1.0.18-preview") does not count. */
fun isNewer(latest: String, current: String): Boolean {
    fun parts(version: String) = version.substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
    val a = parts(latest)
    val b = parts(current)
    for (i in 0 until maxOf(a.size, b.size)) {
        val difference = a.getOrElse(i) { 0 } - b.getOrElse(i) { 0 }
        if (difference != 0) return difference > 0
    }
    return false
}
