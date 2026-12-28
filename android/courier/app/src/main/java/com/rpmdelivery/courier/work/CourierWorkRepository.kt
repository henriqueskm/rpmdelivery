package com.rpmdelivery.courier.work

import com.rpmdelivery.courier.auth.AuthCopy
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.postgrest
import io.ktor.client.plugins.HttpRequestTimeoutException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

interface CourierWorkRepository {
    suspend fun home(): CourierHome
    /** The courier's own earnings by day and store, newest first. */
    suspend fun history(days: Int = 30): List<HistoryDay>
    suspend fun requestShift(restaurantId: String)
    suspend fun endShift(shiftId: String)
    suspend fun startRoute(routeId: String, version: Int)
    /**
     * [position]: where the phone is now, checked against the address pin (more than 300 m: refused with
     * RPM_FAR_FROM_ADDRESS until [confirmFar]). Null when there is no fresh, real reading: never blocked.
     */
    suspend fun completeDelivery(requestId: String, routeId: String, deliveryId: String,
        position: GpsPoint? = null, confirmFar: Boolean = false)
    suspend fun reportFailure(requestId: String, routeId: String, deliveryId: String, reason: FailureReason, notes: String)
    /**
     * An iFood stop that asked for the customer's code (Edge Function ifood-delivery-code): iFood checks the
     * [code] and, when it matches, the delivery is completed with [requestId]. Wrong code: IFOOD_CODE_WRONG.
     * No answer from iFood or the internet: IFOOD_UNAVAILABLE (nothing changed, try again).
     */
    suspend fun verifyDeliveryCode(requestId: String, deliveryId: String, code: String, position: GpsPoint? = null)
    /**
     * A stop with the store's code (the last 4 digits of the customer's phone): the database compares the
     * [code] and, when it matches, completes the delivery with [requestId]. Wrong code: IFOOD_CODE_WRONG (the
     * same card behavior). Too many wrong codes: RPM_DELIVERY_CODE_LOCKED.
     */
    suspend fun completeWithStoreCode(requestId: String, routeId: String, deliveryId: String, code: String,
        position: GpsPoint? = null): Unit = throw WorkProblem(WorkCopy.GENERIC)
    /**
     * "Cheguei": the courier is at the next customer's door. The customer's page says so, their browser
     * hears it and iFood gets the arrival. Repeating it is harmless. Not the next stop: RPM_DELIVERY_STATE.
     */
    suspend fun markArrived(routeId: String, deliveryId: String): Unit = throw WorkProblem(WorkCopy.GENERIC)
    /**
     * "Ir agora": a delivery the store let the courier retry becomes the current stop; the one it was going to
     * waits and comes right after. Also undoes it (see [canGoNow]). Any other stop: RPM_DELIVERY_NOT_RETRY.
     * Repeating it is harmless.
     */
    suspend fun goToRetryNow(routeId: String, deliveryId: String): Unit = throw WorkProblem(WorkCopy.GENERIC)
    /**
     * "Faltou item": an occurrence for the store, which sends what was missing or refunds the customer.
     * The stop at the door or one already delivered on this route. Already resolved: RPM_ISSUE_CLOSED.
     */
    suspend fun reportMissingItems(requestId: String, routeId: String, deliveryId: String, items: List<OrderItem>): Unit =
        throw WorkProblem(WorkCopy.GENERIC)
    /** More than 300 m from the store: refused with RPM_FAR_FROM_STORE. */
    suspend fun arriveAtStore(routeId: String, position: GpsPoint? = null)
    /**
     * Approved shift, on the way: enters the line at the store.
     * [auto]: the GPS saw the phone within 100 m (RPM_NOT_AT_STORE when the server disagrees).
     * Otherwise the swipe: more than 300 m away with a [position], refused with RPM_FAR_FROM_STORE.
     */
    suspend fun arriveForShift(position: GpsPoint? = null, auto: Boolean = false)
    /** Sends 1 to 100 readings of the route in progress. */
    suspend fun recordLocations(routeId: String, points: List<GpsPoint>)
    /** Best effort: asks the server to send the customers' "saiu para entrega" messages. */
    suspend fun notifyCustomers(routeId: String)
    /**
     * On the street: tells the store whether the phone's location works ([problem] null) or why not, so the
     * panel shows "Sem GPS · 5 min". The server keeps the moment it went off. Off the street it changes nothing.
     */
    suspend fun reportLocationState(routeId: String, problem: LocationProblem?) = Unit
    /**
     * While the route waits for the store to decide an occurrence (nothing left to deliver): past the
     * decision deadline the server closes it and the route starts returning. Harmless before that.
     */
    suspend fun settleRoute(routeId: String)
    /** Where the live signal connects (Supabase Realtime); null when no project is configured. */
    val liveEndpoint: String? get() = null
    /** The signed-in user and token for the live signal; null when signed out. */
    suspend fun liveAccess(): LiveAccess? = null
    /** Which store an invite belongs to. Never changes anything. */
    suspend fun inspectInvite(code: String): InviteCheck
    /** Asks the invite's store for a link; the store approves it in the panel. Repeating it is harmless. */
    suspend fun requestMembership(code: String): InviteRequest
    /**
     * "Excluir minha conta": erases the courier's data and closes the login (Edge Function delete-account).
     * Refused with RPM_ACCOUNT_SHIFT_OPEN or RPM_ACCOUNT_STORE_MEMBER. Repeating it after a failure is safe.
     */
    suspend fun deleteAccount()
    /**
     * "Relatar erro ou sugestão": a message to the RPM, not to a store. [requestId] stays the same on every
     * try, so a send repeated after a lost answer is saved once. [context]: app version, Android and phone model.
     */
    suspend fun sendFeedback(requestId: String, kind: FeedbackKind, message: String, context: String): Unit =
        throw WorkProblem(WorkCopy.GENERIC)
    /** Best effort: asks the server to notify the RPM of the message just saved. */
    suspend fun notifyPlatform() = Unit
    /** The courier's own profile photo (JPEG), or null without one. */
    suspend fun photo(): ByteArray?
    /** Uploads or replaces the photo (a square JPEG), then marks it so the stores see it. */
    suspend fun savePhoto(jpeg: ByteArray)
    /** The conversation with the store of the open shift; null without one. */
    suspend fun chat(): ChatView? = null
    /**
     * Sends a message to the store. [clientId] stays the same on every try: a send repeated after a lost
     * answer is saved once. Refused with RPM_CHAT_CLOSED (shift over) or RPM_CHAT_TOO_FAST.
     */
    suspend fun sendMessage(shiftId: String, body: String, clientId: String): ChatMessage = throw WorkProblem(WorkCopy.GENERIC)
    /** The courier opened the conversation: the store's messages are seen (two ticks in the panel). */
    suspend fun markChatRead(shiftId: String) = Unit
    /** The conversation with the customer of a stop on the street. */
    suspend fun customerChat(deliveryId: String): ChatView = throw WorkProblem(WorkCopy.GENERIC)
    /** Sends a message to the customer, saved once per [clientId]; it rings their browser when they asked for it. */
    suspend fun sendCustomerMessage(deliveryId: String, body: String, clientId: String): ChatMessage = throw WorkProblem(WorkCopy.GENERIC)
    /** The courier opened it: the customer's messages are seen (two ticks on their page). */
    suspend fun markCustomerChatRead(deliveryId: String) = Unit
    /** Deletes the photo and the mark. */
    suspend fun removePhoto()
    /**
     * A still image of the streets around the courier's route (Edge Function route-map), [width] by [height] dp,
     * without the pins. Null when there is none to show; the route never waits for it.
     */
    suspend fun routeMap(routeId: String, width: Int, height: Int, dark: Boolean): RouteMap? = null
    /** What the large map needs to draw the streets of this route, from the same function. */
    suspend fun liveMap(routeId: String): LiveMapAccess? = null
}

/** [meters]: with RPM_FAR_FROM_ADDRESS / RPM_FAR_FROM_STORE, how far the phone was. */
class WorkProblem(val safeMessage: String, val code: String? = null, val meters: Int? = null) : Exception(safeMessage) {
    val expired: Boolean get() = code == EXPIRED
    val network: Boolean get() = code == NETWORK
    companion object {
        const val EXPIRED = "EXPIRED"
        const val NETWORK = "NETWORK"
        fun expired() = WorkProblem(AuthCopy.EXPIRED, EXPIRED)
        fun network() = WorkProblem(AuthCopy.NETWORK, NETWORK)
        /** Server refusals carry an RPM_* code; each becomes a sentence for the courier. */
        fun refused(code: String?) = WorkProblem(WorkCopy.forCode(code), code)
        const val FAR_FROM_ADDRESS = "RPM_FAR_FROM_ADDRESS"
        const val FAR_FROM_STORE = "RPM_FAR_FROM_STORE"
        private val FAR = Regex("(RPM_FAR_FROM_(?:ADDRESS|STORE)) ([0-9]{1,6})")
        /** A server refusal from its message; the distance ones carry their meters. */
        fun fromServer(message: String?): WorkProblem {
            val far = FAR.find(message.orEmpty())
            if (far != null) {
                val meters = far.groupValues[2].toInt()
                return WorkProblem(WorkCopy.far(far.groupValues[1], meters), far.groupValues[1], meters)
            }
            return refused(RPM_CODE.find(message.orEmpty())?.value)
        }
    }
}

/** "Cheguei" without the phone's position: refused by the server at a store with a pin, never sent by the app. */
const val POSITION_REQUIRED = "RPM_POSITION_REQUIRED"

/** The iFood delivery code did not match: the card stays open and clears the digits. */
const val IFOOD_CODE_WRONG = "IFOOD_CODE_WRONG"
/** iFood or the internet did not answer: the card keeps the digits for another try. */
const val IFOOD_UNAVAILABLE = "IFOOD_UNAVAILABLE"
/** iFood refused the check for another reason (not "wrong code"): the courier checks the code and tries again. */
const val IFOOD_REFUSED = "IFOOD_REFUSED"
/** The route's departure is still on its way to iFood: try again in a few seconds. */
const val IFOOD_NOT_READY = "IFOOD_NOT_READY"
/** The check failed on our side (an unexpected answer of the function): try again, then the store. */
const val IFOOD_CODE_FAILED = "IFOOD_CODE_FAILED"
/**
 * Answers that end the code card: the stop changed (cancelled, another route, iFood no longer asks) or
 * too many wrong codes. Every other answer is shown inside the card, for another try.
 */
val CODE_CARD_CLOSERS = setOf("RPM_DELIVERY_STATE", "RPM_DELIVERY_NOT_FOUND", "RPM_ROUTE_NOT_FOUND",
    "RPM_IFOOD_CODE_NOT_REQUESTED", "RPM_IFOOD_CODE_LOCKED", "RPM_DELIVERY_CODE_LOCKED", "RPM_DELIVERY_CODE_NOT_REQUIRED")

object WorkCopy {
    const val GENERIC = "Não foi possível concluir. Tente novamente."
    /** "Ir agora" changes the route for everyone (store, customers), so it is not kept on the phone like "Entregue". */
    const val GO_NOW_OFFLINE = "Sem internet, não deu para trocar a entrega. Siga na atual ou tente de novo quando o sinal voltar."
    const val UNEXPECTED = "O aplicativo recebeu uma resposta inesperada. Atualize e tente de novo."
    fun forCode(code: String?): String = when (code) {
        "RPM_PICKUP_NOT_RELEASED" -> "A loja ainda não liberou a retirada. Aguarde a liberação."
        "RPM_ROUTE_STALE" -> "A loja mudou a rota. Confira as entregas e inicie de novo."
        "RPM_ROUTE_STATE" -> "A rota mudou de situação. Confira a tela atualizada."
        "RPM_ROUTE_NOT_FOUND" -> "Esta rota não está mais com você. Fale com a loja."
        "RPM_DELIVERY_STATE", "RPM_DELIVERY_NOT_FOUND" -> "Esta entrega mudou; a loja pode ter cancelado. Confira a rota."
        "RPM_DELIVERY_NOT_RETRY" -> "Só dá para adiantar uma entrega que a loja mandou tentar de novo."
        "RPM_FAILURE_FIELDS" -> "Escolha o motivo. Em \"Outro motivo\", conte o que aconteceu (3 a 500 caracteres)."
        "RPM_COURIER_LINK_REQUIRED" -> "Seu vínculo com esta loja não está ativo. Fale com a loja."
        "RPM_COURIER_REGISTRATION_INCOMPLETE" -> "Complete seu cadastro de motoboy antes de pedir turno."
        "RPM_COURIER_REQUIRED" -> "Complete seu cadastro de motoboy para ver lojas e turnos."
        "RPM_SHIFT_OPEN_ELSEWHERE" -> "Você já tem um turno aberto em outra loja. Encerre aquele turno primeiro."
        "RPM_SHIFT_BUSY" -> "Não dá para encerrar o turno com uma rota em andamento."
        "RPM_SHIFT_NOT_AVAILABLE" -> "Seu turno não está disponível para iniciar a rota. Fale com a loja."
        "RPM_SHIFT_NOT_FOUND", "RPM_SHIFT_STATE" -> "Seu turno mudou. Confira a tela atualizada."
        "RPM_NOT_AT_STORE" -> "A localização ainda não mostra você na loja. Ao chegar, deslize \"Cheguei na loja\"."
        POSITION_REQUIRED -> "Não deu para ver onde você está. Ligue a localização e deslize de novo, ou peça para a loja marcar \"Chegou\"."
        "RPM_ACCOUNT_SHIFT_OPEN" -> "Encerre o turno antes de excluir a conta."
        "RPM_ACCOUNT_STORE_MEMBER" -> "Este login também é de uma loja. Para excluir, use o painel da loja ou fale com o suporte."
        "DELETE_UNAVAILABLE" -> "Não foi possível excluir a conta agora. Tente de novo mais tarde."
        "PHOTO_UNAVAILABLE" -> "Não foi possível salvar a foto agora. Confira a internet e tente de novo."
        "PHOTO_UNREADABLE" -> "Não foi possível abrir esta imagem. Escolha outra foto."
        IFOOD_CODE_WRONG -> "Código não confere. Peça de novo ao cliente."
        IFOOD_UNAVAILABLE -> "Sem internet ou sem resposta do iFood. Tente de novo."
        IFOOD_REFUSED -> "O iFood recusou. Confira o código com o cliente e tente de novo."
        IFOOD_NOT_READY -> "A saída ainda está chegando ao iFood. Tente de novo em instantes."
        IFOOD_CODE_FAILED -> "Não deu para conferir agora. Tente de novo ou fale com a loja."
        "RPM_IFOOD_CODE_LOCKED" -> "Muitas tentativas com código errado. Fale com a loja ou use \"Não consegui entregar\"."
        "RPM_IFOOD_CODE_NOT_REQUESTED" -> "O iFood não pediu código para esta entrega. Atualize a rota."
        "RPM_DELIVERY_CODE_LOCKED" -> "Muitas tentativas com código errado. Fale com a loja ou use \"Não consegui entregar\"."
        "RPM_DELIVERY_CODE_NOT_REQUIRED" -> "A loja não pede mais código nesta entrega. Deslize \"Entregue\"."
        "RPM_DELIVERY_CODE_REQUIRED" -> "Esta entrega pede o código do cliente. Atualize a rota e toque em \"Digitar código de entrega\"."
        "RPM_DELIVERY_CODE_FIELDS" -> "Digite os 4 números do código."
        "RPM_ISSUE_CLOSED" -> "A loja já resolveu o que faltou neste pedido. Se precisar, fale com ela na conversa."
        "RPM_MISSING_ITEMS_FIELDS" -> "Marque o que faltou e toque em \"Avisar a loja\" de novo."
        "RPM_FEEDBACK_FIELDS" -> "Escreva o que aconteceu, com pelo menos 3 letras."
        "RPM_FEEDBACK_TOO_MANY" -> "Você já mandou várias mensagens nesta hora. Espere um pouco e tente de novo."
        "RPM_CHAT_CLOSED" -> "O turno terminou. A mensagem não foi enviada."
        "RPM_CHAT_TOO_FAST" -> "Muitas mensagens seguidas. Espere um pouco e tente de novo."
        "RPM_CHAT_MESSAGE_INVALID" -> "Mensagem vazia ou longa demais."
        "RPM_CHAT_FORBIDDEN" -> "Esta conversa não é mais sua. Atualize a tela."
        else -> GENERIC
    }
    fun far(code: String, meters: Int): String = if (code == WorkProblem.FAR_FROM_STORE)
        "Você está a ${distance(meters)} da loja. Deslize em \"cheguei\" quando estiver nela."
        else "Você está a ${distance(meters)} do endereço da entrega."
    /** "350 m", "1,2 km". */
    fun distance(meters: Int): String = if (meters < 1000) "${(meters + 5) / 10 * 10} m"
        else String.format(java.util.Locale.forLanguageTag("pt-BR"), "%.1f km", meters / 1000.0).replace(",0 km", " km")
}

private val RPM_CODE = Regex("RPM_[A-Z_]+")
/** Storage's answer to an expired access token ("jwt expired", "exp" claim check failed). */
private val EXPIRED_JWT = Regex("jwt expired|\"exp\" claim|token is expired", RegexOption.IGNORE_CASE)

/**
 * Courier commands over the same client and session as [com.rpmdelivery.courier.auth.SupabaseCourierAuth].
 * [gate] is shared with it, so a session refresh never races another refresh or command.
 */
class SupabaseCourierWork(
    private val client: SupabaseClient,
    private val gate: Mutex,
    private val projectUrl: String,
    private val publishableKey: String,
) : CourierWorkRepository {

    override suspend fun home(): CourierHome = parseHome(rpc("get_courier_home"))
    override suspend fun history(days: Int): List<HistoryDay> =
        parseHistory(rpc("get_courier_history", buildJsonObject { put("p_days", days) }))
    override suspend fun requestShift(restaurantId: String) {
        rpc("request_shift", buildJsonObject { put("p_restaurant_id", restaurantId) })
    }
    override suspend fun endShift(shiftId: String) {
        rpc("end_shift", buildJsonObject { put("p_shift_id", shiftId) })
    }
    override suspend fun startRoute(routeId: String, version: Int) {
        rpc("start_route", buildJsonObject { put("p_route_id", routeId); put("p_expected_version", version) })
    }
    override suspend fun completeDelivery(requestId: String, routeId: String, deliveryId: String,
        position: GpsPoint?, confirmFar: Boolean) {
        rpc("complete_delivery", buildJsonObject {
            put("p_request_id", requestId); put("p_route_id", routeId); put("p_delivery_id", deliveryId)
            position(position)
            if (confirmFar) put("p_confirm_far", true)
        })
    }
    override suspend fun completeWithStoreCode(requestId: String, routeId: String, deliveryId: String, code: String,
        position: GpsPoint?) {
        val answer = rpc("complete_delivery_with_code", buildJsonObject {
            put("p_request_id", requestId); put("p_route_id", routeId); put("p_delivery_id", deliveryId)
            put("p_code", code)
            position(position)
        }) as? JsonObject ?: throw WorkProblem(WorkCopy.UNEXPECTED)
        // A wrong code is an answer, not an error, so the database keeps the count.
        if (answer.text("outcome") == "WRONG_CODE") throw WorkProblem.refused(IFOOD_CODE_WRONG)
    }
    /** Only with a reading: an absent position keeps the server's older behavior. */
    private fun kotlinx.serialization.json.JsonObjectBuilder.position(point: GpsPoint?) {
        if (point == null) return
        put("p_latitude", point.latitude); put("p_longitude", point.longitude)
        point.accuracy?.let { put("p_accuracy", it) }
    }
    override suspend fun markArrived(routeId: String, deliveryId: String) {
        rpc("mark_arrived_at_customer", buildJsonObject { put("p_route_id", routeId); put("p_delivery_id", deliveryId) })
    }
    override suspend fun goToRetryNow(routeId: String, deliveryId: String) {
        rpc("go_to_retry_now", buildJsonObject { put("p_route_id", routeId); put("p_delivery_id", deliveryId) })
    }
    override suspend fun reportMissingItems(requestId: String, routeId: String, deliveryId: String, items: List<OrderItem>) {
        rpc("report_missing_items", buildJsonObject {
            put("p_request_id", requestId); put("p_route_id", routeId); put("p_delivery_id", deliveryId)
            put("p_items", buildJsonArray {
                items.forEach { item -> add(buildJsonObject {
                    put("quantity", item.quantity); put("name", item.name)
                    put("details", buildJsonArray { item.details.forEach { add(JsonPrimitive(it)) } })
                }) }
            })
        })
    }
    override suspend fun reportFailure(requestId: String, routeId: String, deliveryId: String, reason: FailureReason, notes: String) {
        rpc("report_delivery_failure", buildJsonObject {
            put("p_request_id", requestId); put("p_route_id", routeId); put("p_delivery_id", deliveryId)
            put("p_reason", reason.name); put("p_notes", notes.trim().ifEmpty { null })
        })
    }
    override suspend fun verifyDeliveryCode(requestId: String, deliveryId: String, code: String, position: GpsPoint?) {
        val body = buildJsonObject {
            put("deliveryId", deliveryId); put("requestId", requestId); put("code", code)
            if (position != null) {
                put("latitude", position.latitude); put("longitude", position.longitude)
                position.accuracy?.let { put("accuracy", it) }
            }
        }.toString().toByteArray()
        client.auth.awaitInitialization()
        val token = client.auth.currentSessionOrNull()?.accessToken ?: throw WorkProblem.expired()
        var (status, answer) = codeCall(token, body)
        if (status == 401) {
            // Expired access token: renew it once (under the gate, like the RPCs), then repeat.
            val renewed = gate.withLock {
                try { client.auth.refreshCurrentSession() }
                catch (error: CancellationException) { throw error }
                catch (_: Exception) { client.auth.clearSession(); throw WorkProblem.expired() }
                client.auth.currentSessionOrNull()?.accessToken ?: throw WorkProblem.expired()
            }
            val retry = codeCall(renewed, body)
            status = retry.first; answer = retry.second
        }
        when (status) {
            in 200..299 -> return
            401 -> { client.auth.clearSession(); throw WorkProblem.expired() }
            422 -> throw WorkProblem.refused(IFOOD_CODE_WRONG)
            409 -> throw WorkProblem.fromServer(answer)
            502 -> throw WorkProblem.refused(IFOOD_REFUSED)
            503 -> throw WorkProblem.refused(if (answer.contains(IFOOD_NOT_READY)) IFOOD_NOT_READY else IFOOD_UNAVAILABLE)
            // 400, 404, 500…: something on our side, never "iFood did not answer".
            else -> throw WorkProblem.refused(IFOOD_CODE_FAILED)
        }
    }

    /** One POST to ifood-delivery-code. No connection counts as iFood not answering: the digits stay. */
    private suspend fun codeCall(token: String, body: ByteArray): Pair<Int, String> = try {
        withContext(Dispatchers.IO) {
            val connection = URL("$projectUrl/functions/v1/ifood-delivery-code").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 15_000
                connection.readTimeout = 45_000
                connection.doOutput = true
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("apikey", publishableKey)
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body) }
                val code = connection.responseCode
                val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                code to (stream?.bufferedReader()?.use { it.readText() }.orEmpty())
            } finally { connection.disconnect() }
        }
    } catch (error: CancellationException) { throw error }
    catch (_: IOException) { throw WorkProblem.refused(IFOOD_UNAVAILABLE) }

    override suspend fun arriveAtStore(routeId: String, position: GpsPoint?) {
        rpc("arrive_at_store", buildJsonObject { put("p_route_id", routeId); position(position) })
    }
    override suspend fun arriveForShift(position: GpsPoint?, auto: Boolean) {
        rpc("arrive_for_shift", buildJsonObject { position(position); put("p_auto", auto) })
    }
    override suspend fun recordLocations(routeId: String, points: List<GpsPoint>) {
        require(points.size in 1..100)
        // Outside the command gate: on a weak signal a GPS batch can take seconds, and "delivered" or
        // "back at the store" must never wait behind it. No refresh here either: a 401 just leaves the
        // points in the buffer for the next tick, after the app's own commands renew the session.
        background("record_courier_locations", buildJsonObject {
            put("p_route_id", routeId)
            put("p_points", buildJsonArray {
                points.forEach { point ->
                    add(buildJsonObject {
                        put("latitude", point.latitude); put("longitude", point.longitude)
                        put("accuracy", point.accuracy); put("recordedAt", point.recordedAt)
                    })
                }
            })
        })
    }

    override suspend fun reportLocationState(routeId: String, problem: LocationProblem?) {
        // Background like the GPS: never waits behind a command, never renews or clears the session.
        background("report_courier_location_state", buildJsonObject {
            put("p_route_id", routeId); put("p_problem", problem?.name)
        })
    }

    override suspend fun inspectInvite(code: String): InviteCheck {
        val result = rpc("inspect_courier_invite", buildJsonObject { put("p_code", code) }) as? JsonObject
            ?: throw WorkProblem(WorkCopy.UNEXPECTED)
        return InviteCheck(result.flag("ok"), result.text("reason"), result.text("restaurantName"), result.flag("registered"))
    }
    override suspend fun requestMembership(code: String): InviteRequest {
        val result = rpc("request_courier_membership", buildJsonObject { put("p_code", code) }) as? JsonObject
            ?: throw WorkProblem(WorkCopy.UNEXPECTED)
        return InviteRequest(result.flag("ok"), result.text("reason"), result.text("status"))
    }
    private fun JsonObject.flag(key: String) = (get(key) as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull

    override suspend fun chat(): ChatView? = parseChatView(rpc("get_courier_chat"))
    override suspend fun sendMessage(shiftId: String, body: String, clientId: String): ChatMessage =
        parseChatMessage(rpc("send_shift_message", buildJsonObject {
            put("p_shift_id", shiftId); put("p_body", body); put("p_client_id", clientId)
        }))
    override suspend fun markChatRead(shiftId: String) {
        rpc("mark_shift_chat_read", buildJsonObject { put("p_shift_id", shiftId) })
    }
    override suspend fun customerChat(deliveryId: String): ChatView =
        parseDeliveryChatView(rpc("get_delivery_chat", buildJsonObject { put("p_delivery_id", deliveryId) }))
    override suspend fun sendCustomerMessage(deliveryId: String, body: String, clientId: String): ChatMessage =
        parseDeliveryMessage(rpc("send_delivery_message", buildJsonObject {
            put("p_delivery_id", deliveryId); put("p_body", body); put("p_client_id", clientId)
        }))
    override suspend fun markCustomerChatRead(deliveryId: String) {
        rpc("mark_delivery_chat_read", buildJsonObject { put("p_delivery_id", deliveryId) })
    }
    override suspend fun settleRoute(routeId: String) {
        rpc("settle_courier_route", buildJsonObject { put("p_route_id", routeId) })
    }

    override val liveEndpoint: String get() = LiveSignals.endpoint(projectUrl, publishableKey)

    // The token as it is now: the timed reads renew it (under the shared gate) when it expires.
    override suspend fun liveAccess(): LiveAccess? {
        val token = client.auth.currentSessionOrNull()?.accessToken ?: return null
        return LiveSignals.userIdOf(token)?.let { LiveAccess(it, token) }
    }

    override suspend fun sendFeedback(requestId: String, kind: FeedbackKind, message: String, context: String) {
        rpc("submit_feedback", buildJsonObject {
            put("p_request_id", requestId); put("p_kind", kind.name); put("p_message", message); put("p_context", context)
        })
    }
    override suspend fun notifyPlatform() = ping("admin-alerts", buildJsonObject { })

    // The answer only carries counts; a missing or failing function never blocks the route.
    override suspend fun notifyCustomers(routeId: String) =
        ping("dispatch-notifications", buildJsonObject { put("routeId", routeId) })

    /** Calls an Edge Function that only sends notices: its answer is not read. */
    private suspend fun ping(function: String, body: JsonObject) { bestEffort(function, body) { it.responseCode } }

    // The session is as it is now: an expired token only means no map until the app's own reads renew it.
    override suspend fun routeMap(routeId: String, width: Int, height: Int, dark: Boolean): RouteMap? =
        bestEffort("route-map", buildJsonObject {
            put("routeId", routeId); put("width", width); put("height", height); put("dark", dark)
            // The app draws Mapbox's logo and credits itself, over every map.
            put("ownCredits", true)
        }) { answer ->
            val frame = if (answer.responseCode == 200) MapFrame.parse(answer.getHeaderField("x-map-frame")) else null
            frame?.let { RouteMap(width, height, it, answer.inputStream.use { stream -> stream.readBytes() }) }
        }

    override suspend fun liveMap(routeId: String): LiveMapAccess? =
        bestEffort("route-map", buildJsonObject { put("routeId", routeId); put("live", true) }) { answer ->
            if (answer.responseCode != 200) return@bestEffort null
            val body = Json.parseToJsonElement(answer.inputStream.use { it.readBytes().decodeToString() }) as? JsonObject
            fun text(name: String) = (body?.get(name) as? JsonPrimitive)?.contentOrNull
            // Only a public token has a place on a phone.
            val token = text("token")?.takeIf { it.startsWith("pk.") } ?: return@bestEffort null
            LiveMapAccess(token, text("dark") ?: return@bestEffort null, text("light") ?: return@bestEffort null)
        }

    /** One POST to an Edge Function that the work never waits for: no renewal of the session, null when signed out. */
    private suspend fun <T> bestEffort(function: String, body: JsonObject, read: (HttpURLConnection) -> T): T? {
        val token = client.auth.currentSessionOrNull()?.accessToken ?: return null
        return withContext(Dispatchers.IO) {
            val connection = URL("$projectUrl/functions/v1/$function").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 10_000
                connection.readTimeout = 15_000
                connection.doOutput = true
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("apikey", publishableKey)
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
                read(connection)
            } finally { connection.disconnect() }
        }
    }

    override suspend fun deleteAccount() {
        client.auth.awaitInitialization()
        val token = client.auth.currentSessionOrNull()?.accessToken ?: throw WorkProblem.expired()
        val (status, body) = try {
            withContext(Dispatchers.IO) {
                val connection = URL("$projectUrl/functions/v1/delete-account").openConnection() as HttpURLConnection
                try {
                    connection.requestMethod = "POST"
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = 15_000
                    connection.readTimeout = 30_000
                    connection.doOutput = true
                    connection.setRequestProperty("Authorization", "Bearer $token")
                    connection.setRequestProperty("apikey", publishableKey)
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.outputStream.use { it.write("{}".toByteArray()) }
                    val code = connection.responseCode
                    val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                    code to (stream?.bufferedReader()?.use { it.readText() }.orEmpty())
                } finally { connection.disconnect() }
            }
        } catch (error: CancellationException) { throw error }
        catch (_: IOException) { throw WorkProblem.network() }
        when (status) {
            in 200..299 -> return
            401 -> { client.auth.clearSession(); throw WorkProblem.expired() }
            409 -> throw WorkProblem.refused(RPM_CODE.find(body)?.value)
            else -> throw WorkProblem.refused("DELETE_UNAVAILABLE")
        }
    }

    override suspend fun photo(): ByteArray? {
        val (status, body) = storage("GET")
        return when (status) {
            in 200..299 -> body
            // No photo yet: Storage answers 400 (older versions) or 404 (newer).
            400, 404 -> null
            else -> throw WorkProblem.refused("PHOTO_UNAVAILABLE")
        }
    }

    override suspend fun savePhoto(jpeg: ByteArray) {
        val (status, _) = storage("POST", jpeg)
        if (status !in 200..299) throw WorkProblem.refused("PHOTO_UNAVAILABLE")
        rpc("set_courier_photo", buildJsonObject { put("p_has_photo", true) })
    }

    override suspend fun removePhoto() {
        val (status, _) = storage("DELETE")
        if (status !in 200..299 && status != 400 && status != 404) throw WorkProblem.refused("PHOTO_UNAVAILABLE")
        rpc("set_courier_photo", buildJsonObject { put("p_has_photo", false) })
    }

    /**
     * The photo file in the private bucket courier-photos, always at "<user id>/avatar.jpg".
     * An expired access token is renewed once (under [gate], like the RPCs) and the call repeated.
     */
    private suspend fun storage(method: String, body: ByteArray? = null): Pair<Int, ByteArray> {
        client.auth.awaitInitialization()
        val session = client.auth.currentSessionOrNull() ?: throw WorkProblem.expired()
        val userId = try { session.user?.id ?: client.auth.retrieveUserForCurrentSession().id }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) { throw WorkProblem.network() }
        val path = "courier-photos/$userId/avatar.jpg"
        val url = if (method == "GET") "$projectUrl/storage/v1/object/authenticated/$path" else "$projectUrl/storage/v1/object/$path"
        var answer = send(url, method, session.accessToken, body)
        if (answer.first in setOf(400, 401, 403) && EXPIRED_JWT.containsMatchIn(answer.second.decodeToString())) {
            val token = gate.withLock {
                try { client.auth.refreshCurrentSession() }
                catch (error: CancellationException) { throw error }
                catch (_: Exception) { client.auth.clearSession(); throw WorkProblem.expired() }
                client.auth.currentSessionOrNull()?.accessToken ?: throw WorkProblem.expired()
            }
            answer = send(url, method, token, body)
        }
        return answer
    }

    private suspend fun send(url: String, method: String, token: String, body: ByteArray?): Pair<Int, ByteArray> = try {
        withContext(Dispatchers.IO) {
            val connection = URL(url).openConnection() as HttpURLConnection
            try {
                connection.requestMethod = method
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 15_000
                connection.readTimeout = 30_000
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("apikey", publishableKey)
                if (body != null) {
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "image/jpeg")
                    connection.setRequestProperty("x-upsert", "true")
                    connection.setRequestProperty("cache-control", "no-cache")
                    connection.outputStream.use { it.write(body) }
                }
                val code = connection.responseCode
                val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                code to (stream?.use { it.readBytes() } ?: ByteArray(0))
            } finally { connection.disconnect() }
        }
    } catch (error: CancellationException) { throw error }
    catch (_: IOException) { throw WorkProblem.network() }

    private suspend fun rpc(name: String, args: JsonObject = buildJsonObject { }): JsonElement = gate.withLock {
        try {
            call(name, args)
        } catch (error: CancellationException) { throw error }
        catch (error: RestException) {
            if (error.statusCode != 401) throw translate(error)
            // Expired access token: renew it once, then repeat. A 401 means nothing was applied.
            try { client.auth.refreshCurrentSession() }
            catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { client.auth.clearSession(); throw WorkProblem.expired() }
            try { call(name, args) }
            catch (cancel: CancellationException) { throw cancel }
            catch (retry: Exception) { throw translate(retry) }
        } catch (error: Exception) { throw translate(error) }
    }

    /** Background traffic (GPS): never takes the gate, never renews or clears the session. */
    private suspend fun background(name: String, args: JsonObject): JsonElement = try {
        call(name, args)
    } catch (error: CancellationException) { throw error }
    catch (error: WorkProblem) { throw error }
    catch (error: RestException) {
        if (error.statusCode == 401) throw WorkProblem.network()
        throw WorkProblem.fromServer(error.message)
    } catch (_: IOException) { throw WorkProblem.network() }
    catch (_: HttpRequestTimeoutException) { throw WorkProblem.network() }
    catch (_: Exception) { throw WorkProblem(WorkCopy.GENERIC) }

    private suspend fun call(name: String, args: JsonObject): JsonElement {
        client.auth.awaitInitialization()
        if (client.auth.currentSessionOrNull() == null) throw WorkProblem.expired()
        val result = client.postgrest.rpc(name, args)
        return Json.parseToJsonElement(result.data.ifBlank { "null" })
    }

    private suspend fun translate(error: Exception): WorkProblem = when (error) {
        is WorkProblem -> error
        is RestException -> if (error.statusCode == 401) {
            client.auth.clearSession(); WorkProblem.expired()
        } else WorkProblem.fromServer(error.message)
        is IOException, is HttpRequestTimeoutException -> WorkProblem.network()
        else -> WorkProblem(WorkCopy.GENERIC)
    }
}

/** Unconfigured APKs never reach a hosted project. */
class UnconfiguredWork : CourierWorkRepository {
    private fun refuse(): Nothing = throw WorkProblem(AuthCopy.CONFIG)
    override suspend fun home(): CourierHome = refuse()
    override suspend fun history(days: Int): List<HistoryDay> = refuse()
    override suspend fun requestShift(restaurantId: String) = refuse()
    override suspend fun endShift(shiftId: String) = refuse()
    override suspend fun startRoute(routeId: String, version: Int) = refuse()
    override suspend fun completeDelivery(requestId: String, routeId: String, deliveryId: String,
        position: GpsPoint?, confirmFar: Boolean) = refuse()
    override suspend fun reportFailure(requestId: String, routeId: String, deliveryId: String, reason: FailureReason, notes: String) = refuse()
    override suspend fun verifyDeliveryCode(requestId: String, deliveryId: String, code: String, position: GpsPoint?) = refuse()
    override suspend fun arriveAtStore(routeId: String, position: GpsPoint?) = refuse()
    override suspend fun arriveForShift(position: GpsPoint?, auto: Boolean) = refuse()
    override suspend fun recordLocations(routeId: String, points: List<GpsPoint>) = refuse()
    override suspend fun notifyCustomers(routeId: String) = Unit
    override suspend fun settleRoute(routeId: String) = Unit
    override suspend fun inspectInvite(code: String): InviteCheck = refuse()
    override suspend fun requestMembership(code: String): InviteRequest = refuse()
    override suspend fun deleteAccount() = refuse()
    override suspend fun photo(): ByteArray? = refuse()
    override suspend fun savePhoto(jpeg: ByteArray) = refuse()
    override suspend fun removePhoto() = refuse()
}
