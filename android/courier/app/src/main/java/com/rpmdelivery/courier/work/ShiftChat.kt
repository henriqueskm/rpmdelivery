package com.rpmdelivery.courier.work

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.JsonArray
import java.time.ZoneId

/**
 * Chat loja ↔ motoboy, one conversation per shift. Kept light: the home read already says how many
 * store messages wait ([ChatSummary]), and the conversation itself is read only while it is open.
 * Ticks: clock = not sent yet (no internet), ✓ = sent, ✓✓ = the store saw it.
 */

/** In get_courier_home: what the store sent that the courier has not seen, and the newest of it. */
data class ChatSummary(val shiftId: String, val unread: Int, val lastId: String?, val lastBody: String?)

data class ChatMessage(val id: String, val clientId: String, val fromStore: Boolean, val body: String,
    val sentAt: String, val readAt: String?)

/** get_courier_chat(): the conversation with the store of the open shift. */
data class ChatView(val shiftId: String, val storeName: String, val open: Boolean, val unread: Int,
    val messages: List<ChatMessage>)

/** A message typed on this phone that the server has not confirmed yet. [failed]: why it was refused. */
data class Outgoing(val shiftId: String, val clientId: String, val body: String, val createdAt: Long, val failed: String? = null)

enum class Tick(val label: String) {
    Pending("Enviando, sem internet por enquanto"),
    Sent("Enviada"),
    Read("Vista pela loja"),
    Failed("Não enviada"),
}

data class ChatLine(val key: String, val mine: Boolean, val body: String, val time: String?, val tick: Tick?, val failed: String? = null)

const val MAX_CHAT_LENGTH = 500
/** While the internet is out, waiting messages go again this often (and on every read that works). */
const val CHAT_RETRY_MS = 10_000L
/** One tap, the most common things a courier says on the street. */
val COURIER_QUICK_REPLIES = listOf("Estou chegando", "Cliente não atende", "Trânsito", "Ok")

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
        ChatLine(it.clientId, mine = !it.fromStore, body = it.body, time = clockTime(it.sentAt, zone),
            tick = if (it.fromStore) null else if (it.readAt != null) Tick.Read else Tick.Sent)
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

/** Whether the conversation is on screen right now (app in front): then a new message does not ring. */
object ChatPresence {
    @Volatile var open: Boolean = false
}
