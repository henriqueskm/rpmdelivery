package com.rpmdelivery.courier.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.Base64

/**
 * "Something changed, read again": counted here so the shift service and the screen both wake up.
 * A reader keeps the count it saw before reading, then waits for a different one or its usual delay.
 */
object LiveNudges {
    private val counter = MutableStateFlow(0L)
    val count: StateFlow<Long> = counter.asStateFlow()
    fun nudge() { counter.value += 1 }

    /** Waits up to [millis] for a nudge after [seen]; returns at once if one already came. */
    suspend fun await(seen: Long, millis: Long) { withTimeoutOrNull(millis) { count.first { it != seen } } }
}

/** Who connects: the signed-in user's id and current access token. */
data class LiveAccess(val userId: String, val token: String)

/** The socket as [LiveSignals] needs it; OkHttp in the app, a fake in tests. */
interface LiveSocket { fun send(text: String): Boolean; fun close() }
interface LiveSocketEvents { fun opened(); fun message(text: String); fun closed() }
fun interface LiveConnector { fun open(url: String, events: LiveSocketEvents): LiveSocket }

/**
 * The courier's live signal while the shift is open: one websocket to Supabase Realtime (Phoenix
 * protocol 1.0.0), joined to the private topic courier:<user id>. The database broadcasts a bare
 * "changed" there when the courier's shift, line or route changes; [onSignal] then has the app read
 * at once instead of at the next timed read. Nothing else travels on it, and nothing is sent but the
 * join, heartbeats and the renewed token. It reconnects on its own (2 s up to 60 s apart); the timed
 * reads stay as the backstop, so a dropped socket only brings back the old delay. A successful join
 * also counts as a signal: whatever changed while it was away is read.
 */
class LiveSignals(
    private val endpoint: String,
    private val access: suspend () -> LiveAccess?,
    private val onSignal: () -> Unit,
    private val scope: CoroutineScope,
    private val connector: LiveConnector = OkHttpLiveConnector,
    private val heartbeatMillis: Long = 25_000,
) {
    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            var failures = 0
            while (isActive) {
                val joined = try { session() } catch (error: CancellationException) { throw error } catch (_: Exception) { false }
                failures = if (joined) 0 else failures + 1
                delay(RETRY_MILLIS[minOf(failures, RETRY_MILLIS.lastIndex)])
            }
        }
    }

    fun stop() { job?.cancel(); job = null }

    private sealed interface Event { object Opened : Event; data class Text(val text: String) : Event; object Closed : Event }

    /** One connection, until it drops. True when it had joined. */
    private suspend fun session(): Boolean {
        val first = access() ?: return false
        val topic = "realtime:courier:${first.userId}"
        val inbox = Channel<Event>(Channel.UNLIMITED)
        val socket = connector.open(endpoint, object : LiveSocketEvents {
            override fun opened() { inbox.trySend(Event.Opened) }
            override fun message(text: String) { inbox.trySend(Event.Text(text)) }
            override fun closed() { inbox.trySend(Event.Closed) }
        })
        var joined = false
        try {
            if (withTimeoutOrNull(CONNECT_MILLIS) { inbox.receive() } != Event.Opened) return false
            var ref = 1
            var token = first.token
            socket.send(frame(topic, "phx_join", "1", buildJsonObject {
                putJsonObject("config") {
                    putJsonObject("broadcast") { put("ack", false); put("self", false) }
                    putJsonObject("presence") { put("key", ""); put("enabled", false) }
                    put("postgres_changes", buildJsonArray { })
                    put("private", true)
                }
                put("access_token", token)
            }, joinRef = "1"))
            var awaitingBeat: String? = null
            while (true) {
                val event = withTimeoutOrNull(heartbeatMillis) { inbox.receive() }
                if (event == null) {
                    if (awaitingBeat != null) return joined // The server stopped answering.
                    ref += 1; awaitingBeat = ref.toString()
                    socket.send(frame("phoenix", "heartbeat", awaitingBeat, JsonObject(emptyMap())))
                    val now = access() ?: return joined
                    if (now.userId != first.userId) return joined
                    if (now.token != token) {
                        token = now.token; ref += 1
                        socket.send(frame(topic, "access_token", ref.toString(), buildJsonObject { put("access_token", token) }))
                    }
                    continue
                }
                if (event != Event.Opened && event !is Event.Text) return joined
                val message = (event as? Event.Text)?.let { parse(it.text) } ?: continue
                val name = message.text("event")
                val status = (message["payload"] as? JsonObject)?.text("status")
                when {
                    message.text("topic") == "phoenix" && message.text("ref") == awaitingBeat -> awaitingBeat = null
                    message.text("topic") != topic -> Unit
                    name == "phx_reply" && message.text("ref") == "1" ->
                        if (status == "ok") { joined = true; onSignal() } else return joined
                    name == "broadcast" -> if (joined) onSignal()
                    name == "phx_close" || name == "phx_error" -> return joined
                    name == "system" && status == "error" -> return joined
                }
            }
        } finally {
            socket.close()
        }
    }

    private fun parse(text: String): JsonObject? =
        try { Json.parseToJsonElement(text).jsonObject } catch (_: Exception) { null }

    private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull

    private fun frame(topic: String, event: String, ref: String, payload: JsonObject, joinRef: String? = null) =
        buildJsonObject {
            put("topic", topic); put("event", event); put("payload", payload); put("ref", ref)
            if (joinRef != null) put("join_ref", joinRef)
        }.toString()

    companion object {
        private const val CONNECT_MILLIS = 10_000L
        private val RETRY_MILLIS = longArrayOf(2_000, 2_000, 5_000, 15_000, 30_000, 60_000)

        /** wss://<project>/realtime/v1/websocket with the publishable key, protocol 1.0.0. */
        fun endpoint(projectUrl: String, publishableKey: String): String =
            projectUrl.trimEnd('/').replaceFirst("https://", "wss://").replaceFirst("http://", "ws://") +
                "/realtime/v1/websocket?apikey=" + java.net.URLEncoder.encode(publishableKey, "UTF-8") + "&vsn=1.0.0"

        /** The user id ("sub") inside an access token; null when it cannot be read. */
        fun userIdOf(token: String): String? = try {
            val body = token.split('.')[1]
            val json = String(Base64.getUrlDecoder().decode(body.padEnd((body.length + 3) / 4 * 4, '=')))
            (Json.parseToJsonElement(json).jsonObject["sub"] as? JsonPrimitive)?.contentOrNull
        } catch (_: Exception) { null }
    }
}

/** OkHttp's websocket; one client for the app. Redirects are not followed. */
object OkHttpLiveConnector : LiveConnector {
    private val client by lazy { OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build() }

    override fun open(url: String, events: LiveSocketEvents): LiveSocket {
        val socket = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = events.opened()
            override fun onMessage(webSocket: WebSocket, text: String) = events.message(text)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); events.closed() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = events.closed()
        })
        return object : LiveSocket {
            override fun send(text: String) = socket.send(text)
            override fun close() { socket.close(1000, null) }
        }
    }
}
