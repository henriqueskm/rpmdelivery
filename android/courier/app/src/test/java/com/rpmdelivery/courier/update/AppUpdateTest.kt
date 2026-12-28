package com.rpmdelivery.courier.update

import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

@OptIn(ExperimentalCoroutinesApi::class)
class AppUpdateTest {
    @get:Rule val temp = TemporaryFolder()

    private class FakeSource(var latest: String? = "1.0.19") : UpdateSource {
        var asked = 0
        var offline = false
        var content = "apk"
        var hold: CompletableDeferred<Unit>? = null
        override suspend fun latest(): String? { asked++; if (offline) throw IOException("offline"); return latest }
        override suspend fun download(version: String, to: File, progress: (Long, Long) -> Unit) {
            progress(1, 4)
            hold?.await()
            if (offline) throw IOException("offline")
            to.writeText(content)
            progress(4, 4)
        }
    }
    private val source = FakeSource()
    private var now = 0L
    private val dir get() = File(temp.root, "update")
    private fun TestScope.update(current: String = "1.0.18") =
        AppUpdate(source, current, dir, valid = { it.exists() && it.readText() == "apk" }, scope = backgroundScope, clock = { now })
    private fun test(body: suspend TestScope.() -> Unit) = runTest(UnconfinedTestDispatcher()) { body() }

    @Test fun versionsAreComparedNumberByNumber() {
        assertTrue(isNewer("1.0.10", "1.0.9"))
        assertTrue(isNewer("1.1", "1.0.30"))
        assertFalse(isNewer("1.0.18", "1.0.18"))
        assertFalse(isNewer("1.0.17", "1.0.18"))
        assertFalse("the preview of the same version", isNewer("1.0.18", "1.0.18-preview"))
    }

    @Test fun onlyACourierReleaseAddressNamesAVersion() {
        val releases = "https://github.com/henriqueskm/rpmdelivery/releases"
        assertEquals("1.0.19", releaseVersion("$releases/download/motoboy-v1.0.19/RpmDelivery-Motoboy.apk"))
        assertNull("the printer app", releaseVersion("$releases/download/rpm-impressora-teste-11/RpmImpressora.zip"))
        assertNull(releaseVersion("$releases/download/motoboy-v../x"))
        assertNull(releaseVersion("https://github.com/login"))
        assertNull(releaseVersion(null))
    }

    @Test fun upToDateShowsNothingAndClearsAnOldDownload() = test {
        dir.mkdirs(); File(dir, "RpmDelivery-Motoboy-1.0.18.apk").writeText("apk")
        source.latest = "1.0.18"
        val update = update()
        update.check()
        assertEquals(UpdateState.None, update.state.value)
        assertFalse("37 MB do not stay on the phone", dir.exists())
    }

    @Test fun asksAtMostOnceAnHourButTriesAgainAfterNoConnection() = test {
        source.offline = true
        val update = update()
        update.check()
        assertEquals("no internet: nothing to show", UpdateState.None, update.state.value)
        source.offline = false
        update.check()
        assertEquals(UpdateState.Available("1.0.19"), update.state.value)
        update.check()
        assertEquals(2, source.asked)
        now += AppUpdate.CHECK_EVERY_MS
        update.check()
        assertEquals(3, source.asked)
    }

    @Test fun oneTapDownloadsAndLeavesItReady() = test {
        val hold = CompletableDeferred<Unit>(); source.hold = hold
        val update = update()
        update.check(); update.download()
        assertEquals(UpdateState.Downloading("1.0.19", 25), update.state.value)
        now += AppUpdate.CHECK_EVERY_MS
        update.check()
        assertEquals("coming back to the app does not disturb the download", UpdateState.Downloading("1.0.19", 25), update.state.value)
        hold.complete(Unit)
        val ready = update.state.value as UpdateState.Ready
        assertEquals("apk", ready.apk.readText())
    }

    @Test fun aDownloadThatSurvivedTheAppBeingClosedIsReadyAtOnce() = test {
        update().run { check(); download() }
        val reopened = update()
        reopened.check()
        assertTrue(reopened.state.value is UpdateState.Ready)
    }

    @Test fun aFailedOrBrokenDownloadCanBeTriedAgain() = test {
        val update = update()
        update.check()
        source.offline = true
        update.download()
        assertEquals(UpdateState.Failed("1.0.19"), update.state.value)
        source.offline = false
        source.content = "half"
        update.download()
        assertEquals("a broken file is never offered", UpdateState.Failed("1.0.19"), update.state.value)
        assertFalse(dir.exists())
        source.content = "apk"
        update.download()
        assertTrue(update.state.value is UpdateState.Ready)
    }
}
