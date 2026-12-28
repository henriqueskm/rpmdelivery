package com.rpmdelivery.courier.ui.components

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.update.AppUpdates
import com.rpmdelivery.courier.update.GitHubReleases
import com.rpmdelivery.courier.update.Installer
import com.rpmdelivery.courier.update.UpdateState

/** What [UpdateNotice] shows and does. [allowed]: Android already lets RpmDelivery install its update. */
class UpdatePrompt(
    val state: UpdateState,
    val allowed: Boolean = true,
    val download: () -> Unit = {},
    val install: () -> Unit = {},
    val browser: () -> Unit = {},
)

/**
 * The newer version of the app, when there is one. Only while the courier is [free], with no route in hand:
 * installing closes the app for a moment, which would stop the GPS of a delivery. The download itself goes on.
 */
@Composable
fun rememberUpdatePrompt(inShift: Boolean, free: Boolean): UpdatePrompt? {
    // The test app (".demo") is another app for Android: the published APK never replaces it.
    if (BuildConfig.DEBUG) return null
    val context = LocalContext.current
    val update = AppUpdates.get(context)
    val state by update.state.collectAsState()
    var allowed by remember { mutableStateOf(Installer.allowed(context)) }
    LifecycleResumeEffect(Unit) {
        allowed = Installer.allowed(context)
        update.check()
        onPauseOrDispose { }
    }
    fun open(intent: Intent) = try { context.startActivity(intent); true } catch (_: ActivityNotFoundException) { false }

    // Asked for: Android's installer opens by itself once the download ended and the app is on screen, also
    // when coming back from the permission page (Android may restart the app there, hence saveable).
    var wanted by rememberSaveable { mutableStateOf(false) }
    val ready = state as? UpdateState.Ready
    LifecycleResumeEffect(ready, wanted, free) {
        if (wanted && ready != null && free && Installer.allowed(context)) {
            wanted = false
            if (!Installer.open(context, ready.apk, inShift)) update.installerFailed()
        }
        onPauseOrDispose { }
    }
    if (!free) return null
    return UpdatePrompt(state, allowed,
        download = { wanted = true; update.download() },
        install = {
            wanted = true
            if (!Installer.allowed(context) && !open(Installer.permissionPage(context))) { wanted = false; update.installerFailed() }
        },
        browser = { open(Intent(Intent.ACTION_VIEW, GitHubReleases.LATEST_APK.toUri())) })
}

/** One line on Início: there is a new version, and its button. Nothing at all when the app is up to date. */
@Composable
internal fun UpdateNotice(prompt: UpdatePrompt?) {
    when (val state = prompt?.state) {
        null, UpdateState.None -> Unit
        is UpdateState.Available -> Notice("Versão nova do app", "Baixa cerca de 40 MB.") { MiniButton("Atualizar", onClick = prompt.download) }
        is UpdateState.Downloading -> Notice("Baixando a versão nova", state.percent?.let { "$it%" } ?: "Começando…", below = { Progress(state.percent) })
        is UpdateState.Ready -> if (prompt.allowed) Notice("Versão nova pronta", "Toque em Instalar e confirme.") { MiniButton("Instalar", onClick = prompt.install) }
            else Notice("Falta permitir a instalação", "Ligue a chave e volte. É só na primeira vez.") { MiniButton("Permitir", onClick = prompt.install) }
        is UpdateState.Failed -> Notice("Não deu para atualizar", "Confira a internet e o espaço no celular.",
            below = { Quiet("Baixar pelo navegador", onClick = prompt.browser) }) { MiniButton("Tentar", name = "Tentar de novo", onClick = prompt.download) }
    }
}

@Composable
private fun Notice(title: String, detail: String, below: (@Composable () -> Unit)? = null, action: (@Composable () -> Unit)? = null) {
    Group(Modifier.testTag("app-update")) {
        // Read out when it changes ("Versão nova pronta"), but not at each percent of the download.
        Line(title, detail, if (below == null) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier,
            leading = { IconTile(R.drawable.line_download) }, trailing = action)
        below?.invoke()
    }
}

@Composable
private fun Progress(percent: Int?) {
    val bar = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)
    val track = MaterialTheme.colorScheme.surfaceVariant
    if (percent == null) LinearProgressIndicator(bar, color = CoralFill, trackColor = track)
    else LinearProgressIndicator(progress = { percent / 100f }, modifier = bar, color = CoralFill, trackColor = track)
}
