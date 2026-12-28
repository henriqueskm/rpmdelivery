package com.rpmdelivery.courier.update

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/**
 * The same fixed link the couriers already receive, always pointing to the "Latest" release. Publishing a
 * release is all it takes for the notice to show up: there is no second place to update.
 */
object GitHubReleases : UpdateSource {
    private const val RELEASES = "https://github.com/henriqueskm/rpmdelivery/releases"
    private const val APK = "RpmDelivery-Motoboy.apk"
    const val LATEST_APK = "$RELEASES/latest/download/$APK"

    /** The fixed link answers with the address of the newest version: only that answer is read, no APK is downloaded. */
    override suspend fun latest(): String? = withContext(Dispatchers.IO) {
        val connection = open(LATEST_APK).apply { instanceFollowRedirects = false; requestMethod = "HEAD" }
        try { releaseVersion(connection.getHeaderField("Location")) } finally { connection.disconnect() }
    }

    override suspend fun download(version: String, to: File, progress: (Long, Long) -> Unit) = withContext(Dispatchers.IO) {
        val connection = open("$RELEASES/download/motoboy-v$version/$APK")
        try {
            if (connection.responseCode != HttpURLConnection.HTTP_OK) throw IOException("HTTP ${connection.responseCode}")
            val total = connection.contentLengthLong.coerceAtLeast(0)
            var done = 0L
            connection.inputStream.use { input ->
                to.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        ensureActive()
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        done += read
                        progress(done, total)
                    }
                }
            }
            if (total > 0 && done != total) throw IOException("Interrupted download")
        } finally { connection.disconnect() }
    }

    private fun open(address: String) = (URL(address).openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 30_000
    }
}
