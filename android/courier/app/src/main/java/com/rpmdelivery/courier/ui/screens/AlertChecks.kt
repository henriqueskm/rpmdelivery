package com.rpmdelivery.courier.ui.screens

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.shift.PickupWake
import com.rpmdelivery.courier.shift.RouteBubble

/** One thing the phone must allow for the alerts to reach a pocket, as it is now, and how to turn it on. */
class AlertCheck(
    val title: String,
    val icon: Int,
    /** Why, in a few words. */
    val why: String,
    /** What to say on the waiting screen while it is off. */
    val missing: String,
    val on: Boolean,
    /** The long explanation, behind the "?". */
    val more: String? = null,
    /** Good to have, but the alerts arrive without it. */
    val optional: Boolean = false,
    val fix: () -> Unit,
)

/** What is on and off now, read again each time the app comes back to the screen (from the settings page, for example). */
@Composable
fun rememberAlertChecks(): List<AlertCheck> {
    val context = LocalContext.current
    var reads by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) { reads++; onPauseOrDispose { } }
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { reads++ }
    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { reads++ }
    fun open(intent: Intent) { try { context.startActivity(intent) } catch (_: ActivityNotFoundException) { } }
    return remember(reads) {
        val bubble = RouteBubble.allowed(context)
        listOf(
            AlertCheck("Notificações", R.drawable.line_bell, "Toca na sua vez e na liberação", "As notificações estão desligadas.",
                NotificationManagerCompat.from(context).areNotificationsEnabled(),
                "O celular toca quando a loja aprova seu turno, quando você é o próximo da fila e quando a rota é liberada.") {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                    askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                else open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
            },
            // Couriers of other apps complain they don't know when they are being followed: say exactly when.
            AlertCheck("Localização", R.drawable.line_place, "Só durante o turno", "A localização está desligada.", hasLocation(context),
                "Na ida para a loja, a localização fica no celular, só para você entrar na fila. Na rota, a loja e o " +
                    "próximo cliente veem você chegando. Na fila e fora do turno, não. " +
                    "Escolha \"Durante o uso do app\": não precisa \"o tempo todo\".") {
                askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            },
            AlertCheck("Bateria sem restrição", R.drawable.line_battery, "Avisa com a tela apagada", "O uso de bateria está restrito.",
                (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)) {
                askBatteryExemption(context)
            },
            AlertCheck("Abrir na liberação", R.drawable.line_screen, "A tela acende já na rota", "O app não abre sozinho na liberação.",
                PickupWake.allowed(context)) { PickupWake.settings(context)?.let(::open) },
            AlertCheck("Botão sobre o Maps", R.drawable.line_layers, "Volta para o app com um toque", "", bubble,
                "Na rota, um botão redondo fica sobre o Maps e volta para o app com um toque. " +
                    "E se você estiver em outro app quando a retirada for liberada, o RpmDelivery abre sozinho." +
                    // Android blocks this switch for apps installed from a link ("configuração restrita").
                    if (bubble) "" else "\nSe a chave estiver bloqueada: Configurações → Apps → RpmDelivery Motoboy → ⋮ → " +
                        "\"Permitir configurações restritas\". Depois, volte e ligue.", optional = true) {
                open(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${context.packageName}".toUri()))
            },
        )
    }
}

/** What keeps the phone from ringing: off and not optional. */
internal fun List<AlertCheck>.off() = filter { !it.on && !it.optional }
