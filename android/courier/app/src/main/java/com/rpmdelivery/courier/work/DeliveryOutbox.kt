package com.rpmdelivery.courier.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/**
 * "Entregue" swiped with no signal (a garage, a basement, a weak street): the delivery waits on the phone and
 * goes by itself when the internet is back, with the same request id, so the server never applies it twice.
 * [position] is where the phone was at the swipe: the server checks it against the address, not where the
 * courier is when it finally goes.
 */
data class PendingDelivery(
    val requestId: String,
    val routeId: String,
    val deliveryId: String,
    val customerName: String,
    val position: GpsPoint?,
    val confirmFar: Boolean,
)

/** Where the waiting deliveries survive the app being closed (SharedPreferences on the phone, memory in tests). */
interface PendingStorage {
    fun read(): String?
    fun write(value: String?)
}

class MemoryPendingStorage(private var value: String? = null) : PendingStorage {
    override fun read() = value
    override fun write(value: String?) { this.value = value }
}

/** What the courier reads when the swipe went to the phone, and when it finally reached the store. */
const val PENDING_SAVED = "Sem internet: a entrega ficou guardada no celular e vai sozinha quando o sinal voltar. Pode seguir."
const val PENDING_SENT = "A entrega guardada foi enviada para a loja."

/** The line that stays on screen while deliveries wait on the phone. */
fun pendingText(count: Int): String = if (count == 1) "1 entrega guardada no celular. Ela vai sozinha quando o sinal voltar."
    else "$count entregas guardadas no celular. Elas vão sozinhas quando o sinal voltar."

/**
 * One per process (the screens and the shift service share it): the app on screen sends what waits on each
 * read, and the shift service on each of its reads, so it also goes with the phone in the pocket.
 */
class DeliveryOutbox(private val storage: PendingStorage) {
    private val mutable = MutableStateFlow(decode(storage.read()))
    val pending: StateFlow<List<PendingDelivery>> = mutable.asStateFlow()
    private val sending = Mutex()
    private val refusals = MutableStateFlow<List<String>>(emptyList())

    /** Waits on the phone. The same stop again (a second swipe) keeps the first request. */
    fun add(delivery: PendingDelivery) {
        mutable.update { list -> if (list.any { it.deliveryId == delivery.deliveryId }) list else list + delivery }
        storage.write(encode(mutable.value))
    }

    /** What the server refused since the last time the screen asked, in the courier's words. Read once. */
    fun takeRefusals(): List<String> = refusals.value.also { refusals.value = emptyList() }

    /**
     * Sends in the order they were swiped, stopping at the first one the internet did not carry. A server
     * refusal (the store cancelled the order, the route ended) drops that one and says why; anything else
     * keeps it for the next try. Returns the routes that got a delivery, to ring their next customers.
     */
    suspend fun flush(repository: CourierWorkRepository): Set<String> = sending.withLock {
        val sent = mutableSetOf<String>()
        for (delivery in mutable.value.toList()) {
            try {
                repository.completeDelivery(delivery.requestId, delivery.routeId, delivery.deliveryId,
                    delivery.position, delivery.confirmFar)
                sent += delivery.routeId
                remove(delivery)
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                if (error.code?.startsWith("RPM_") != true) break
                remove(delivery)
                refusals.update { it + "A entrega de ${delivery.customerName} não foi registrada: ${error.safeMessage}" }
            } catch (_: Exception) { break }
        }
        sent
    }

    private fun remove(delivery: PendingDelivery) {
        mutable.update { list -> list.filterNot { it.requestId == delivery.requestId } }
        storage.write(encode(mutable.value).takeIf { mutable.value.isNotEmpty() })
    }

    private companion object {
        fun encode(list: List<PendingDelivery>): String = buildJsonArray {
            list.forEach { d ->
                add(buildJsonObject {
                    put("requestId", d.requestId); put("routeId", d.routeId); put("deliveryId", d.deliveryId)
                    put("customerName", d.customerName); put("confirmFar", d.confirmFar)
                    d.position?.let { p ->
                        put("latitude", p.latitude); put("longitude", p.longitude)
                        put("accuracy", p.accuracy); put("recordedAt", p.recordedAt)
                    }
                })
            }
        }.toString()

        /** Anything unreadable is dropped rather than crash the app at start. */
        fun decode(text: String?): List<PendingDelivery> = runCatching {
            (Json.parseToJsonElement(text ?: return emptyList()) as JsonArray).mapNotNull { element ->
                val o = element as? JsonObject ?: return@mapNotNull null
                fun s(key: String) = (o[key] as? JsonPrimitive)?.contentOrNull
                fun d(key: String) = (o[key] as? JsonPrimitive)?.doubleOrNull
                val lat = d("latitude"); val lon = d("longitude"); val at = s("recordedAt")
                PendingDelivery(
                    requestId = s("requestId") ?: return@mapNotNull null,
                    routeId = s("routeId") ?: return@mapNotNull null,
                    deliveryId = s("deliveryId") ?: return@mapNotNull null,
                    customerName = s("customerName").orEmpty(),
                    position = if (lat != null && lon != null && at != null) GpsPoint(lat, lon, d("accuracy"), at) else null,
                    confirmFar = (o["confirmFar"] as? JsonPrimitive)?.booleanOrNull == true,
                )
            }
        }.getOrDefault(emptyList())
    }
}

/**
 * The route as the courier sees it while deliveries wait on the phone: those stops already delivered and the
 * next one in front, as the server will have it once they go. With nothing left, the way back to the store
 * (unless an occurrence still waits for the store). The next read with the internet replaces it all.
 */
fun withPending(home: CourierHome, pending: List<PendingDelivery>): CourierHome {
    val route = home.route ?: return home
    val waiting = pending.filter { it.routeId == route.routeId }.map { it.deliveryId }.toSet()
    if (waiting.isEmpty() || route.status != "ON_ROUTE") return home
    val stops = route.stops.map { if (it.deliveryId in waiting && it.status in setOf("NEXT", "ON_ROUTE")) it.copy(status = "DELIVERED") else it }
    val nextId = route.nextDeliveryId?.takeIf { it !in waiting }
        ?: stops.filter { it.status == "ON_ROUTE" }.sortedWith(compareBy({ it.retryQueued }, { it.sequence })).firstOrNull()?.deliveryId
    val shown = stops.map { if (it.deliveryId == nextId && it.status == "ON_ROUTE") it.copy(status = "NEXT") else it }
    val status = if (nextId == null && shown.none { it.status == "ATTEMPT_FAILED" }) "RETURNING" else route.status
    return home.copy(route = route.copy(stops = shown, nextDeliveryId = nextId, status = status))
}

/** The server's rule for "entregue longe do endereço": more than 300 m, minus the reading's accuracy (up to 100 m). */
fun farFromAddress(stop: Stop, position: GpsPoint?): Int? {
    val lat = stop.latitude ?: return null
    val lon = stop.longitude ?: return null
    position ?: return null
    val distance = meters(position.latitude, position.longitude, lat, lon)
    return distance.takeIf { it - minOf(position.accuracy ?: 0.0, 100.0) > 300 }
}
