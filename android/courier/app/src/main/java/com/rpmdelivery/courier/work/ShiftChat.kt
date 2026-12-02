package com.rpmdelivery.courier.work

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.JsonArray
import java.time.ZoneId

/**
 * Chat loja ↔ motoboy, one conversation per shift, and chat motoboy ↔ cliente, one per delivery on the
 * street. Kept light: the home read already says what waits ([ChatSummary], [CustomerChatSummary]), and
 * a conversation is read only while it is open. Both share [ChatView] and the outbox: the view's id is
 * the shift, or the delivery. Ticks: clock = not sent yet (no internet), ✓ = sent, ✓✓ = seen.
 */

/** In get_courier_home: what the store sent that the courier has not seen, and the newest of it. */
data class ChatSummary(val shiftId: String, val unread: Int, val lastId: String?, val lastBody: String?)

/** [theirs]: from the other side, the store or the customer. */
data class ChatMessage(val id: String, val clientId: String, val theirs: Boolean, val body: String,
    val sentAt: String, val readAt: String?)

/**
 * In get_courier_home: a stop on the street the courier can talk about with its customer (the store's
 * own orders; iFood talks to its customers itself), what the customer sent unseen and the newest of it.
 */
data class CustomerChatSummary(val deliveryId: String, val open: Boolean, val unread: Int, val lastId: String?, val lastBody: String?)

/**
 * get_courier_chat(): the conversation with the store of the open shift ([shiftId], [storeName]).
 * get_delivery_chat(): the conversation with a customer ([shiftId] holds the delivery, [storeName] the customer).
 */
data class ChatView(val shiftId: String, val storeName: String, val open: Boolean, val unread: Int,
    val messages: List<ChatMessage>)

/**
 * A message typed on this phone that the server has not confirmed yet. [failed]: why it was refused.
 * [shiftId] is the conversation: the shift, or the delivery when [customer].
 */
data class Outgoing(val shiftId: String, val clientId: String, val body: String, val createdAt: Long, val failed: String? = null,
    val customer: Boolean = false)

enum class Tick(val label: String) {
    Pending("Enviando, sem internet por enquanto"),
    Sent("Enviada"),
    Read("Vista pela loja"),
    Failed("Não enviada"),
    ;
    /** What it says in the conversation with a customer. */
    fun label(customer: Boolean) = if (customer && this == Read) "Vista pelo cliente" else label
}

data class ChatLine(val key: String, val mine: Boolean, val body: String, val time: String?, val tick: Tick?, val failed: String? = null)

const val MAX_CHAT_LENGTH = 500
/** While the internet is out, waiting messages go again this often (and on every read that works). */
const val CHAT_RETRY_MS = 10_000L
/** One tap, the most common things a courier says on the street. */
val COURIER_QUICK_REPLIES = listOf("Estou chegando", "Cliente não atende", "Trânsito", "Ok")
/** To the customer: on the motorcycle only these go (one tap); typing waits until the courier stops. */
val CUSTOMER_QUICK_REPLIES = listOf("Cheguei", "Estou chegando", "Não encontro o endereço", "Pode descer?")

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content
private fun JsonObject.required(key: String): String = text(key) ?: throw WorkProblem(WorkCopy.UNEXPECTED)

fun parseChatSummary(value: JsonObject?): ChatSummary? = value?.let {
    ChatSummary(it.required("shiftId"), it.text("unread")?.toIntOrNull() ?: 0, it.text("lastId"), it.text("lastBody"))
}

fun parseChatMessage(element: JsonElement): ChatMessage {
    val m = element as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    val from = m.required("from")
    if (from != "STORE" && from != "COURIER") throw WorkProblem(WorkCopy.UNEXPECTED)
    return ChatMessage(m.required("id"), m.required("clientId"), from == "STORE", m.text("body").orEmpty(),
        m.required("sentAt"), m.text("readAt"))
}

/** null: no open shift, so no conversation. */
fun parseChatView(element: JsonElement): ChatView? {
    if (element is JsonNull) return null
    val v = element as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    return ChatView(v.required("shiftId"), v.text("storeName").orEmpty(),
        (v["open"] as? JsonPrimitive)?.booleanOrNull ?: false, v.text("unread")?.toIntOrNull() ?: 0,
        (v["messages"] as? JsonArray).orEmpty().map(::parseChatMessage))
}

/** get_delivery_chat() and send_delivery_message(): the customer's messages are the other side's. */
fun parseDeliveryMessage(element: JsonElement): ChatMessage {
    val m = element as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    val from = m.required("from")
    if (from != "CUSTOMER" && from != "COURIER") throw WorkProblem(WorkCopy.UNEXPECTED)
    return ChatMessage(m.required("id"), m.required("clientId"), from == "CUSTOMER", m.text("body").orEmpty(),
        m.required("sentAt"), m.text("readAt"))
}

fun parseDeliveryChatView(element: JsonElement): ChatView {
    val v = element as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
    return ChatView(v.required("deliveryId"), v.text("customerName").orEmpty(),
        (v["open"] as? JsonPrimitive)?.booleanOrNull ?: false, v.text("unread")?.toIntOrNull() ?: 0,
        (v["messages"] as? JsonArray).orEmpty().map(::parseDeliveryMessage))
}

/** The waiting messages the server already has are done waiting. */
fun settleOutgoing(outgoing: List<Outgoing>, view: ChatView?): List<Outgoing> {
    if (view == null) return outgoing
    val saved = view.messages.mapTo(HashSet()) { it.clientId }
    return outgoing.filterNot { it.clientId in saved }
}

/** The conversation as shown: the server's messages, then the ones still waiting on this phone. */
fun chatLines(view: ChatView?, outgoing: List<Outgoing>, zone: ZoneId = ZoneId.systemDefault()): List<ChatLine> {
    val saved = view?.messages.orEmpty()
    val known = saved.mapTo(HashSet()) { it.clientId }
    return saved.map {
        ChatLine(it.clientId, mine = !it.theirs, body = it.body, time = clockTime(it.sentAt, zone),
            tick = if (it.theirs) null else if (it.readAt != null) Tick.Read else Tick.Sent)
    } + outgoing.filter { it.clientId !in known && (view == null || it.shiftId == view.shiftId) }.map {
        ChatLine(it.clientId, mine = true, body = it.body, time = null,
            tick = if (it.failed != null) Tick.Failed else Tick.Pending, failed = it.failed)
    }
}

/** What a refused send says. null = no answer (no internet): the message keeps the clock and goes again. */
fun chatRefusal(problem: WorkProblem): String? = if (problem.network) null else problem.safeMessage

/**
 * A new store message worth a ring: unseen, and not the one already rung for. The first read after the
 * service starts compares with nothing and rings nothing: the courier just opened the app and sees the badge.
 */
fun chatAlert(before: CourierHome?, after: CourierHome): ChatSummary? {
    if (before == null) return null
    val chat = after.chat?.takeIf { it.unread > 0 && it.lastId != null } ?: return null
    return if (chat.lastId == before.chat?.lastId) null else chat
}

/** A new customer message worth a ring, as [chatAlert]: unseen, and not the one already rung for. */
fun customerChatAlert(before: CourierHome?, after: CourierHome): CustomerChatSummary? {
    if (before == null) return null
    return after.customerChats.firstOrNull { chat ->
        chat.unread > 0 && chat.lastId != null && chat.lastId != before.customerChats.find { it.deliveryId == chat.deliveryId }?.lastId
    }
}

/**
 * Whether the phone is moving, from the shift service's GPS on the route: while riding, the customer
 * conversation offers only the quick replies. A reading older than 20 s says nothing (standing still).
 */
object Motion {
    private const val FRESH_MS = 20_000L
    /** 9 km/h: faster than walking to the door. */
    private const val MOVING_MPS = 2.5f
    @Volatile private var speed = 0f
    @Volatile private var at = 0L
    fun record(speedMps: Float, atMillis: Long = System.currentTimeMillis()) { speed = speedMps; at = atMillis }
    fun moving(now: Long = System.currentTimeMillis()): Boolean = now - at in 0..FRESH_MS && speed >= MOVING_MPS
}

/** Whether the conversation is on screen right now (app in front): then a new message does not ring. */
object ChatPresence {
    @Volatile var open: Boolean = false
}
