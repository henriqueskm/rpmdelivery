package com.rpmdelivery.courier.work

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * A store the courier is linked to. Only ACTIVE links can ask for a shift, and only they carry the
 * store's phone, address and pin (to call it or find the way there).
 */
data class Store(
    val restaurantId: String,
    val name: String,
    val linkStatus: String,
    val phone: String? = null,
    val address: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
) {
    val active: Boolean get() = linkStatus == "ACTIVE"
}

/** A link the store refused (REJECTED) or suspended (SUSPENDED), and when. Never asks for shifts. */
data class RefusedStore(val restaurantId: String, val name: String, val linkStatus: String, val since: String?) {
    val suspended: Boolean get() = linkStatus == "SUSPENDED"
}

/** The courier's open shift. [queuePosition] exists only while waiting in line. */
data class Shift(
    val shiftId: String,
    val restaurantId: String,
    val restaurantName: String,
    val status: String,
    val queuePosition: Int?,
    /** When the courier entered the line (arrival at the store or last return to it). */
    val availableSince: String? = null,
    /**
     * Approved, but not at the store yet: not in line until the GPS sees the phone there, the courier
     * swipes "Cheguei na loja" or the store marks the arrival. Older servers never say it (always false).
     */
    val onTheWay: Boolean = false,
)

/** The store on the route: where to return. No customer phone ever reaches the app. */
data class StoreContact(
    val name: String,
    val phone: String?,
    val address: String?,
    val latitude: Double?,
    val longitude: Double?,
)

data class Stop(
    val deliveryId: String,
    val sequence: Int,
    val status: String,
    val retryQueued: Boolean,
    val customerName: String,
    val address: String,
    val complement: String?,
    val neighborhood: String?,
    val reference: String?,
    val notes: String?,
    val latitude: Double?,
    val longitude: Double?,
    val deadlineAt: String?,
    val attempts: Int,
    /** How the customer pays here; null when the store did not say (older orders). */
    val payment: StopPayment? = null,
    /** A code at the door (iFood's, or the store's): "Digitar código de entrega" takes the place of "Entregue". */
    val codeRequired: Boolean = false,
    /**
     * The store's code, not iFood's: the last 4 digits of the customer's phone, which the app never has.
     * The database checks it (complete_delivery_with_code).
     */
    val storeCode: Boolean = false,
    /** When the server saw the courier at the door (GPS within 100 m or "Cheguei"); null before. */
    val arrivedAt: String? = null,
    /** The server knows the arrival (it sends arrivedAt): only then is there a "Cheguei" to press. */
    val arrivalKnown: Boolean = false,
    /** What the customer ordered (iFood or a printed receipt), to check at the door; empty when the order brought none. */
    val items: List<OrderItem> = emptyList(),
)

/** One line of the order: "2x X-Bacon", with its options and the customer's note under it. */
data class OrderItem(val quantity: Int, val name: String, val details: List<String> = emptyList()) {
    val line: String get() = "${quantity}x $name"
}

/**
 * PAID: nothing to collect. CASH, CARD, PIX: collect [amountDueCents] at the door; cash may come
 * with a bill to change ([changeForCents], "troco para R$ 100").
 */
data class StopPayment(val method: String, val amountDueCents: Int?, val changeForCents: Int?) {
    val collects: Boolean get() = method != "PAID"
    /** Card, or Pix by the card machine's QR. */
    val needsMachine: Boolean get() = method == "CARD" || method == "PIX"
    /** The change the courier hands back. */
    val changeCents: Int? get() = if (method == "CASH" && changeForCents != null && amountDueCents != null)
        (changeForCents - amountDueCents).takeIf { it > 0 } else null
}

/** The line the courier reads first at the door. */
fun paymentTitle(payment: StopPayment?): String = when {
    payment == null -> "Pagamento não informado"
    !payment.collects -> "Já pago · não cobrar"
    else -> "Cobrar ${reais(payment.amountDueCents ?: 0)} " + when (payment.method) {
        "CASH" -> "em dinheiro"
        "CARD" -> "no cartão"
        else -> "no Pix"
    }
}

/**
 * The payment beside the deadline, in half a card: how to collect ("Cobrar no cartão"), the one thing to
 * read ("R$ 45,90") and what else the courier needs, in short lines under it.
 */
data class PaymentFact(val label: String, val value: String, val details: List<String> = emptyList())

fun paymentFact(payment: StopPayment?): PaymentFact {
    if (payment == null) return PaymentFact("Pagamento", "Não informado", listOf("Pergunte à loja antes de entregar"))
    if (!payment.collects) return PaymentFact("Pagamento", "Já pago", listOf("Não cobrar"))
    val amount = reais(payment.amountDueCents ?: 0)
    return when (payment.method) {
        "CASH" -> PaymentFact("Cobrar dinheiro", amount, payment.changeCents?.let {
            listOf("Troco p/ ${reais(payment.changeForCents ?: 0).removeSuffix(",00")}", "Devolva ${reais(it)}")
        }.orEmpty())
        "CARD" -> PaymentFact("Cobrar no cartão", amount, listOf("Na maquininha"))
        else -> PaymentFact("Cobrar no Pix", amount, listOf("QR da maquininha ou chave da loja"))
    }
}

/** What to take from the store for the stops still to deliver: the card machine, change, questions. */
data class RouteKit(val machineStops: Int, val changeCents: Int, val changeStops: Int, val unknownStops: Int) {
    val needsMachine: Boolean get() = machineStops > 0
    val isEmpty: Boolean get() = machineStops == 0 && changeStops == 0 && unknownStops == 0
}

fun routeKit(route: CourierRoute): RouteKit {
    val open = route.stops.filter { it.status !in setOf("DELIVERED", "CANCELLED", "RETURN_TO_STORE") }
    val change = open.mapNotNull { it.payment?.changeCents }
    return RouteKit(
        machineStops = open.count { it.payment?.needsMachine == true },
        changeCents = change.sum(),
        changeStops = change.size,
        unknownStops = open.count { it.payment == null },
    )
}

private fun entregasCount(count: Int) = if (count == 1) "1 entrega" else "$count entregas"

/** "Leve com você", one line each. */
fun kitLines(kit: RouteKit): List<String> = buildList {
    if (kit.needsMachine) add("Maquininha: ${entregasCount(kit.machineStops)} no cartão ou Pix")
    if (kit.changeStops > 0) add("Troco: ${reais(kit.changeCents)} para ${entregasCount(kit.changeStops)} em dinheiro")
    if (kit.unknownStops > 0) add("${entregasCount(kit.unknownStops)} sem pagamento informado: pergunte na loja")
}

data class CourierRoute(
    val routeId: String,
    val status: String,
    val version: Int,
    val nextDeliveryId: String?,
    val pickupReleased: Boolean,
    val store: StoreContact,
    val stops: List<Stop>,
) {
    val next: Stop? get() = stops.firstOrNull { it.deliveryId == nextDeliveryId }
    val delivered: Int get() = stops.count { it.status == "DELIVERED" }
    /** Stops already settled on the street: delivered, waiting for the store or going back. */
    val settled: Int get() = stops.count { it.status in setOf("DELIVERED", "ATTEMPT_FAILED", "RETURN_TO_STORE", "CANCELLED") }
    val toReturn: Int get() = stops.count { it.status in setOf("ATTEMPT_FAILED", "RETURN_TO_STORE") }
    /** Deliveries the store let the courier try again, still waiting their turn. */
    val retries: Int get() = stops.count { it.status == "ON_ROUTE" && it.retryQueued }
}

/**
 * "Ir agora" on a stop of the list: a delivery that failed and the store let the courier try again, before its
 * turn (he may still be close to it). While he goes to one, the stop that waits for him has it too, to go
 * back after a tap by mistake. The others follow the store's order; the server has the same rule.
 */
fun canGoNow(route: CourierRoute, stop: Stop): Boolean {
    if (route.status != "ON_ROUTE" || stop.status != "ON_ROUTE") return false
    if (stop.retryQueued) return true
    return route.next?.retryQueued == true &&
        route.stops.filter { it.status == "ON_ROUTE" && !it.retryQueued }.minByOrNull { it.sequence }?.deliveryId == stop.deliveryId
}

/** What the courier did and earned today, across stores (encosta + deliveries). */
data class Today(val deliveries: Int, val shiftFeeCents: Int, val deliveryFeesCents: Int, val totalCents: Int)

/** One day at one store in the history. */
data class HistoryDay(
    val day: String,
    val restaurantName: String,
    val deliveries: Int,
    val shiftFeeCents: Int,
    val deliveryFeesCents: Int,
    val totalCents: Int,
)

data class CourierHome(
    val stores: List<Store>,
    val shift: Shift?,
    val route: CourierRoute?,
    val today: Today? = null,
    val refusedStores: List<RefusedStore> = emptyList(),
    /** The courier's last shift, when the store ended it (in the last 12 hours, no newer shift). */
    val shiftEndedByStore: ShiftEnded? = null,
    /** The conversation with the store of the open shift: what waits unseen. Older servers: null. */
    val chat: ChatSummary? = null,
    /** The stops of the route on the street with a customer conversation. Older servers: none. */
    val customerChats: List<CustomerChatSummary> = emptyList(),
)

/** A shift the store ended ("Fechar o dia"), not the courier. */
data class ShiftEnded(val shiftId: String, val restaurantName: String, val endedAt: String?)

/** "Cozinha da Vila encerrou seu turno às 23:40." */
fun shiftEndedText(ended: ShiftEnded, zone: ZoneId = ZoneId.systemDefault()): String =
    "${ended.restaurantName.ifBlank { "A loja" }} encerrou seu turno" + (clockTime(ended.endedAt, zone)?.let { " às $it" } ?: "") + "."

/** 3700 → "R$ 37,00". */
fun reais(cents: Int): String = "R$ " + java.text.NumberFormat.getNumberInstance(java.util.Locale.forLanguageTag("pt-BR")).apply {
    minimumFractionDigits = 2; maximumFractionDigits = 2
}.format(cents / 100.0)

/** "2026-11-14" → "sex., 14/11" in Portuguese. */
fun historyDate(day: String): String = runCatching {
    java.time.LocalDate.parse(day).format(DateTimeFormatter.ofPattern("EEE, dd/MM", java.util.Locale.forLanguageTag("pt-BR")))
}.getOrDefault(day)

private fun JsonObject.cents(key: String): Int = text(key)?.toIntOrNull()?.takeIf { it >= 0 } ?: throw WorkProblem(WorkCopy.UNEXPECTED)

fun parseHistory(element: JsonElement): List<HistoryDay> {
    val days = element as? JsonArray ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    return days.map { item ->
        val day = item as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
        HistoryDay(day.required("day"), day.text("restaurantName").orEmpty(), day.cents("deliveries"),
            day.cents("shiftFeeCents"), day.cents("deliveryFeesCents"), day.cents("totalCents"))
    }
}

enum class FailureReason(val label: String) {
    CUSTOMER_NOT_FOUND("Cliente não estava no local"),
    CUSTOMER_NOT_RESPONDING("Cliente não atende"),
    ADDRESS_PROBLEM("Problema no endereço"),
    OTHER("Outro motivo"),
}

/** Labels the courier reads on each stop. */
fun stopLabel(stop: Stop): String = when (stop.status) {
    "NEXT" -> "Agora"
    "ON_ROUTE" -> if (stop.retryQueued) "Nova tentativa" else "Na sequência"
    "ASSIGNED" -> "Na rota"
    "DELIVERED" -> "Entregue"
    "ATTEMPT_FAILED" -> "Aguardando a loja"
    "RETURN_TO_STORE" -> "Devolver na loja"
    "CANCELLED" -> "Cancelada pela loja"
    else -> "Na rota"
}

/**
 * The same tones as the store's panel: green with time to spare, orange at 10 minutes or less,
 * red at 5 or less, and red when late.
 */
enum class DeadlineTone { ON_TIME, NEAR, CRITICAL, LATE }

/** [left] is the time ("Atrasado 3h54"), [limit] the hour it counts to ("era até 11:30"). */
data class Countdown(val left: String, val limit: String, val tone: DeadlineTone) {
    val text: String get() = "$left · $limit"
}

const val NEAR_DEADLINE_MINUTES = 10L
const val CRITICAL_DEADLINE_MINUTES = 5L

/**
 * The stop's deadline as a countdown: "Faltam 25 min · até 19:40", "Atrasado 3 min · era até 19:40".
 * Minutes left round up and minutes late round down, like the store's panel. Null without a deadline.
 */
fun countdown(deadlineAt: String?, now: java.time.Instant, zone: ZoneId = ZoneId.systemDefault()): Countdown? {
    val due = deadlineAt?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return null
    val clock = clockTime(deadlineAt, zone)
    val millis = java.time.Duration.between(now, due).toMillis()
    fun span(minutes: Long) = if (minutes < 60) "$minutes min"
        else "${minutes / 60}h" + (minutes % 60).let { if (it > 0) "$it".padStart(2, '0') else "" }
    if (millis <= 0) {
        val late = -millis / 60_000
        val lateText = when {
            late == 0L -> "Atrasado agora"
            late >= 48 * 60 -> "Atrasado ${late / (24 * 60)} dias"
            late >= 24 * 60 -> "Atrasado 1 dia"
            else -> "Atrasado ${span(late)}"
        }
        return Countdown(lateText, "era até $clock", DeadlineTone.LATE)
    }
    val left = (millis + 59_999) / 60_000
    val tone = when {
        left <= CRITICAL_DEADLINE_MINUTES -> DeadlineTone.CRITICAL
        left <= NEAR_DEADLINE_MINUTES -> DeadlineTone.NEAR
        else -> DeadlineTone.ON_TIME
    }
    return Countdown("Faltam ${span(left)}", "até $clock", tone)
}

private val CEP = Regex("""\d{5}-?\d{3}""")

/**
 * The address to read at a glance: "Rua X, 480" without the country, the CEP and, when it is the
 * store's own city, the "Cidade - UF" part. A bairro the provider glued to the number ("480 - Centro")
 * goes too when [neighborhood] already shows it. Display only: navigation keeps the full address.
 */
fun shortAddress(address: String, neighborhood: String? = null, storeAddress: String? = null): String {
    val parts = address.split(",").map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
    if (parts.size <= 1) return address.trim()
    while (parts.size > 1 && (parts.last().lowercase() in setOf("brasil", "brazil") || CEP.matches(parts.last()))) parts.removeAt(parts.lastIndex)
    val last = parts.last()
    val city = last.substringBefore(" - ").trim()
    if (parts.size > 1 && " - " in last && !last.first().isDigit() && storeAddress?.contains(city, ignoreCase = true) == true) {
        parts.removeAt(parts.lastIndex)
    }
    val bairro = neighborhood?.trim().orEmpty()
    return parts.joinToString(", ") { part ->
        if (bairro.isNotEmpty() && part.substringAfter(" - ", "").trim().equals(bairro, ignoreCase = true)) part.substringBefore(" - ").trim()
        else part
    }
}

/** Local clock time (HH:mm) of a server timestamp, or null when absent or unreadable. */
fun clockTime(value: String?, zone: ZoneId = ZoneId.systemDefault()): String? = value?.let {
    runCatching { OffsetDateTime.parse(it).atZoneSameInstant(zone).format(DateTimeFormatter.ofPattern("HH:mm")) }.getOrNull()
}

private fun JsonObject.text(key: String): String? =
    (this[key] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content
private fun JsonObject.required(key: String): String = text(key) ?: throw WorkProblem(WorkCopy.UNEXPECTED)
private fun JsonObject.child(key: String): JsonObject? = this[key] as? JsonObject
private fun JsonObject.list(key: String): List<JsonObject> = (this[key] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }

/** A stop's items: an unreadable one is left out rather than refusing the whole route. */
fun parseItems(element: JsonElement?): List<OrderItem> = (element as? JsonArray).orEmpty().mapNotNull { raw ->
    val item = raw as? JsonObject ?: return@mapNotNull null
    val name = item.text("name")?.trim()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
    val details = (item["details"] as? JsonArray).orEmpty()
        .mapNotNull { (it as? JsonPrimitive)?.takeUnless { p -> p is JsonNull || !p.isString }?.content?.trim()?.takeIf(String::isNotEmpty) }
    OrderItem(item.text("quantity")?.toIntOrNull()?.takeIf { it in 1..99 } ?: 1, name, details)
}

/** Reads get_courier_home(). Anything outside the contract is refused instead of guessed. */
fun parseHome(element: JsonElement): CourierHome {
    val root = element as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    return CourierHome(
        stores = root.list("stores").map {
            Store(it.required("restaurantId"), it.required("name"), it.required("linkStatus"),
                it.text("phone"), it.text("address"), it.text("latitude")?.toDoubleOrNull(), it.text("longitude")?.toDoubleOrNull())
        },
        // Older servers do not send it: no refused links to show.
        refusedStores = root.list("refusedStores").map {
            RefusedStore(it.required("restaurantId"), it.required("name"), it.required("linkStatus"), it.text("since"))
        },
        shift = root.child("shift")?.let {
            Shift(it.required("shiftId"), it.required("restaurantId"), it.text("restaurantName").orEmpty(),
                it.required("status"), it.text("queuePosition")?.toIntOrNull(), it.text("availableSince"),
                onTheWay = it.required("status") == "AVAILABLE" && it.containsKey("arrivedAt") && it.text("arrivedAt") == null)
        },
        route = root.child("route")?.let(::parseRoute),
        today = root.child("today")?.let {
            Today(it.cents("deliveries"), it.cents("shiftFeeCents"), it.cents("deliveryFeesCents"), it.cents("totalCents"))
        },
        // Older servers do not send it: nothing to tell.
        shiftEndedByStore = root.child("shiftEndedByStore")?.let {
            ShiftEnded(it.required("shiftId"), it.text("restaurantName").orEmpty(), it.text("endedAt"))
        },
        chat = parseChatSummary(root.child("chat")),
        customerChats = root.list("customerChats").map {
            CustomerChatSummary(it.required("deliveryId"), it.text("open") == "true", it.text("unread")?.toIntOrNull() ?: 0,
                it.text("lastId"), it.text("lastBody"))
        },
    )
}

/** A payment the app cannot read is shown as not informed, never guessed. */
private fun parsePayment(payment: JsonObject): StopPayment? {
    val method = payment.text("method")?.takeIf { it in setOf("PAID", "CASH", "CARD", "PIX") } ?: return null
    val due = payment.text("amountDueCents")?.toIntOrNull()?.takeIf { it > 0 }
    val change = payment.text("changeForCents")?.toIntOrNull()?.takeIf { it > 0 }
    if (method != "PAID" && due == null) return null
    return StopPayment(method, if (method == "PAID") null else due, if (method == "CASH") change else null)
}

fun parseRoute(route: JsonObject): CourierRoute {
    val store = route.child("restaurant")
    return CourierRoute(
        routeId = route.required("routeId"),
        status = route.required("status"),
        version = route.required("version").toIntOrNull() ?: throw WorkProblem(WorkCopy.UNEXPECTED),
        nextDeliveryId = route.text("nextDeliveryId"),
        pickupReleased = route.text("pickupReleasedAt") != null,
        store = StoreContact(store?.text("name").orEmpty(), store?.text("phone"), store?.text("address"),
            store?.text("latitude")?.toDoubleOrNull(), store?.text("longitude")?.toDoubleOrNull()),
        stops = route.list("stops").map { stop ->
            Stop(
                deliveryId = stop.required("deliveryId"),
                sequence = stop.text("sequence")?.toIntOrNull() ?: 0,
                status = stop.required("status"),
                retryQueued = stop.text("retryQueuedAt") != null,
                customerName = stop.text("customerName").orEmpty(),
                address = stop.text("address").orEmpty(),
                complement = stop.text("complement"),
                neighborhood = stop.text("neighborhood"),
                reference = stop.text("reference"),
                notes = stop.text("notes"),
                latitude = stop.text("latitude")?.toDoubleOrNull(),
                longitude = stop.text("longitude")?.toDoubleOrNull(),
                deadlineAt = stop.text("deadlineAt"),
                attempts = stop.text("attempts")?.toIntOrNull() ?: 0,
                payment = stop.child("payment")?.let(::parsePayment),
                // Older servers do not send it: "Entregue" as before.
                codeRequired = stop.text("codeRequired") == "true",
                // Older servers send no codeKind: a code is always iFood's.
                storeCode = stop.text("codeRequired") == "true" && stop.text("codeKind") == "STORE",
                // Older servers do not send it: no "Cheguei", as before.
                arrivedAt = stop.text("arrivedAt"),
                arrivalKnown = stop.containsKey("arrivedAt"),
                // Older servers and orders typed in the panel: none, and the app shows no list.
                items = parseItems(stop["items"]),
            )
        },
    )
}
