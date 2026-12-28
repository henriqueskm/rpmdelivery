package com.rpmdelivery.courier.shift

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.net.toUri
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.rpmdelivery.courier.MainActivity
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.work.CourierHome
import com.rpmdelivery.courier.work.LocationCopy
import com.rpmdelivery.courier.work.LocationProblem
import com.rpmdelivery.courier.work.ShiftAlert
import com.rpmdelivery.courier.work.alertText

/** The two channels: the quiet "in shift" line, and the alerts that ring with RpmDelivery's own sound. */
object ShiftNotifications {
    const val ONGOING_ID = 2000
    private const val ONGOING_CHANNEL = "turno"
    /**
     * Since 1.0.3 the alerts ring with RpmDelivery's sound (res/raw/rpm_aviso.wav: a motorcycle starting
     * plus a "plim"; source and license in android/courier/README.md), so the courier knows it is the
     * store without looking.
     * Android never changes the sound of an existing channel: this is a new one, and the old one goes.
     */
    private const val ALERT_CHANNEL = "avisos_rpm"
    private const val OLD_ALERT_CHANNEL = "avisos"

    fun alertSound(context: Context): Uri = "android.resource://${context.packageName}/${R.raw.rpm_aviso}".toUri()
    private val alertAudio: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    fun createChannels(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(NotificationChannelCompat.Builder(ONGOING_CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
            .setName("Turno em andamento").setDescription("Mostra a fila ou a rota enquanto o turno está aberto.").build())
        manager.createNotificationChannel(NotificationChannelCompat.Builder(ALERT_CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH)
            .setName("Avisos da loja").setDescription("Turno aprovado, próximo da fila, rota pronta para retirada e mensagens da loja.")
            .setSound(alertSound(context), alertAudio)
            .setVibrationEnabled(true)
            .build())
        manager.deleteNotificationChannel(OLD_ALERT_CHANNEL)
    }

    private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(context, 0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** The persistent line of the foreground service. It never carries a customer's data. */
    fun ongoing(context: Context, home: CourierHome?, tracking: Boolean, problem: LocationProblem? = null) =
        NotificationCompat.Builder(context, ONGOING_CHANNEL)
        .setSmallIcon(R.drawable.navigation_arrow)
        .setContentTitle(home?.shift?.restaurantName?.let { "Em turno · $it" } ?: "Em turno")
        .setContentText(ongoingText(home, tracking, problem))
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setContentIntent(openApp(context))
        .build()

    fun ongoingText(home: CourierHome?, tracking: Boolean, problem: LocationProblem? = null): String {
        val shift = home?.shift
        val route = home?.route
        return when {
            route != null && route.status == "RETURNING" -> "Voltando para a loja" + street(tracking, problem)
            route != null && route.status == "ON_ROUTE" -> "Rota em andamento" + street(tracking, problem)
            route != null && route.pickupReleased -> "Rota pronta para retirada"
            route != null -> "A loja está montando sua rota"
            shift?.status == "PENDING" -> "Aguardando a loja aprovar seu turno"
            shift?.onTheWay == true -> "Turno aprovado · venha para a loja"
            shift?.queuePosition != null -> "${shift.queuePosition}º da fila"
            else -> "Turno aberto"
        }
    }

    /** On the street without the GPS on, the line itself says what brings it back. */
    private fun street(tracking: Boolean, problem: LocationProblem?) = when {
        problem != null -> LocationCopy.ongoing(problem)
        tracking -> " · localização ativa"
        else -> " · abra o app para ligar a localização"
    }

    /**
     * Android refused the GPS with the app in the background (a weak connection at the route start, for
     * example). Rings once per route; opening the app turns it on, and this line goes away.
     */
    const val LOCATION_OFF_ID = 2012
    fun locationOff(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val text = "Abra o app para o cliente e a loja verem você chegando."
        NotificationManagerCompat.from(context).notify(LOCATION_OFF_ID, NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle("Sua localização não ligou")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build())
    }
    fun cancelLocationOff(context: Context) = NotificationManagerCompat.from(context).cancel(LOCATION_OFF_ID)

    /**
     * On the street with the phone's location switch off, or without the app's permission (phone test
     * 2026-12-08: nothing said it). Rings with the store's sound and stays until the location is back; the
     * service rings it again every two minutes while it stays off. Same place as "não ligou": one location line.
     * Its button goes straight to the phone's location switch; a tap on the line opens the app, which explains.
     */
    fun locationProblem(context: Context, problem: LocationProblem) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val text = LocationCopy.text(problem)
        val builder = NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle(LocationCopy.title(problem))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .setOngoing(true)
            .setContentIntent(openApp(context))
        // Without the permission only the app can ask for it (Android's own dialog), so the line opens the app.
        if (problem == LocationProblem.SWITCHED_OFF) builder.addAction(0, LocationCopy.action(problem),
            PendingIntent.getActivity(context, 4, LocationCheck.switchIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        NotificationManagerCompat.from(context).notify(LOCATION_OFF_ID, builder.build())
    }

    /** Rings once per moment. Without the notification permission (Android 13+) it stays silent. */
    fun alert(context: Context, alert: ShiftAlert, home: CourierHome) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val builder = NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle(alert.title)
            .setContentText(alertText(alert, home))
            .setStyle(NotificationCompat.BigTextStyle().bigText(alertText(alert, home)))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
        if (alert == ShiftAlert.PICKUP_RELEASED) {
            // Screen off or locked: turns the screen on and opens the route over the lock screen (PickupWake).
            val wake = PendingIntent.getActivity(context, 1, PickupWake.intent(context),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            builder.setCategory(NotificationCompat.CATEGORY_ALARM).setFullScreenIntent(wake, true).setContentIntent(wake)
        }
        NotificationManagerCompat.from(context).notify(alert.id, builder.build())
    }

    fun cancel(context: Context, alert: ShiftAlert) = NotificationManagerCompat.from(context).cancel(alert.id)

    /** One line per conversation, replaced by each new message: "Mensagem de Cozinha da Vila". */
    const val CHAT_ID = 2010
    fun chat(context: Context, storeName: String, body: String, unread: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val store = storeName.ifBlank { "a loja" }
        val title = if (unread > 1) "$unread mensagens de $store" else "Mensagem de $store"
        NotificationManagerCompat.from(context).notify(CHAT_ID, NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(openChat(context))
            .build())
    }
    fun cancelChat(context: Context) = NotificationManagerCompat.from(context).cancel(CHAT_ID)

    const val CUSTOMER_CHAT_ID = 2011
    /** A customer wrote from the tracking page: "Mensagem de Maria", opening that conversation. */
    fun customerChat(context: Context, deliveryId: String, customerName: String, body: String, unread: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val who = customerName.ifBlank { "o cliente" }
        val title = if (unread > 1) "$unread mensagens de $who" else "Mensagem de $who"
        NotificationManagerCompat.from(context).notify(CUSTOMER_CHAT_ID, NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 3,
                Intent(context, MainActivity::class.java).setAction(OPEN_CUSTOMER_CHAT).putExtra(EXTRA_DELIVERY, deliveryId)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build())
    }
    fun cancelCustomerChat(context: Context) = NotificationManagerCompat.from(context).cancel(CUSTOMER_CHAT_ID)
    const val OPEN_CUSTOMER_CHAT = "com.rpmdelivery.courier.OPEN_CUSTOMER_CHAT"
    const val EXTRA_DELIVERY = "deliveryId"

    /** Opens the app straight on the conversation. */
    const val OPEN_CHAT = "com.rpmdelivery.courier.OPEN_CHAT"
    private fun openChat(context: Context): PendingIntent = PendingIntent.getActivity(context, 2,
        Intent(context, MainActivity::class.java).setAction(OPEN_CHAT)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    fun sessionEnded(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(context).notify(2009, NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle("Entre de novo no aplicativo")
            .setContentText("Sua sessão expirou. Os avisos da fila e a localização pararam.")
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build())
    }

    const val UPDATED_ID = 2013

    /** The app was replaced by its new version with the shift open: it must be opened again to follow the queue. */
    fun updated(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        createChannels(context)
        NotificationManagerCompat.from(context).notify(UPDATED_ID, NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.navigation_arrow)
            .setContentTitle("App atualizado")
            .setContentText("Toque para abrir e continuar recebendo os avisos da fila.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build())
    }
}
