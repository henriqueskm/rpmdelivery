package com.rpmdelivery.courier.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

data class WorkState(
    val home: CourierHome? = null,
    val loading: Boolean = true,
    val busy: Boolean = false,
    /** The last read failed for lack of connection; [home] is the last known screen. */
    val offline: Boolean = false,
    /** A refusal or failure the courier must read. */
    val message: String? = null,
    /** What just worked. */
    val notice: String? = null,
    /** Which part of the app is on screen, chosen in the side menu. */
    val section: Section = Section.Home,
    /** Earnings history: read only when the courier opens it; [historyError] when it could not be read. */
    val history: List<HistoryDay>? = null,
    val historyLoading: Boolean = false,
    val historyError: String? = null,
    /** A store's invite from a QR Code, a link or a typed code. Survives sign-in, never a restart. */
    val invite: InviteCard? = null,
    /** "Entregue" far from the address: the courier confirms or not. */
    val farPrompt: FarPrompt? = null,
    /** The iFood delivery code card, open over the route. */
    val codePrompt: CodePrompt? = null,
    /** Meu cadastro: the courier's photo (JPEG), read when the section opens; null without one. */
    val photo: ByteArray? = null,
    val photoLoading: Boolean = false,
    /** Sending or removing the photo. */
    val photoSaving: Boolean = false,
    /** The conversation with the store, open in full screen over the work. */
    val chatOpen: Boolean = false,
    /** Read only while it is open; null before the first read or without an open shift. */
    val chat: ChatView? = null,
    /** The last read of the conversation failed (the screen keeps what it had). */
    val chatFailed: Boolean = false,
    /** Messages typed here that the server has not confirmed: the clock, or why it refused them. */
    val outbox: List<Outgoing> = emptyList(),
    /** The open conversation is with the customer of this delivery (a stop on the street), not with the store. */
    val customerChatId: String? = null,
    /** On the street, the "Clientes" tab of the conversations: the route's customers to pick from. */
    val customerList: Boolean = false,
    /** Counts the times "Rota pronta para retirada" opened the app: the screen closes what was over the route. */
    val routeCalls: Int = 0,
    /** The order's items, open over the stop: at the door, to check with the customer. */
    val itemsCheck: ItemsCheck? = null,
    /** Stops whose items already opened once at the door (they open again only from "Ver itens"). */
    val itemsSeen: Set<String> = emptySet(),
    /** Stops checked with the customer at the door ("Conferi" or "Faltou item"): only these can be delivered. */
    val itemsChecked: Set<String> = emptySet(),
    /** "Entregue" swiped with no signal, waiting on the phone to go by itself. */
    val pendingDeliveries: Int = 0,
    /** "Relatar erro ou sugestão": sending, sent, or why it was not. */
    val feedback: FeedbackStatus = FeedbackStatus(),
) {
    /** Store messages the courier has not seen: the badge on the "Loja" tab. */
    val storeUnread: Int get() = home?.chat?.unread ?: 0
    /** Customer messages the courier has not seen, across the route: the badge on the "Clientes" tab. */
    val customerUnread: Int get() = home?.customerChats?.sumOf { it.unread } ?: 0
    /** On the street the conversations have two tabs: the store and the route's customers. */
    val hasCustomers: Boolean get() = home?.customerChats?.isNotEmpty() == true
    /** The badge on the conversations button: the store's and the customers' unseen messages. */
    val chatUnread: Int get() = if (chatOpen) 0 else storeUnread + customerUnread
    val historyOpen: Boolean get() = section == Section.Earnings
}

/** "Confira com o cliente": the stop's items, opened once at the door (swipe or GPS) or from "Ver itens". */
data class ItemsCheck(val deliveryId: String, val customerName: String, val reference: String?, val items: List<OrderItem>)

/** What the store reads when the courier taps "Faltou item": the order, the customer and what is missing. */
fun missingMessage(check: ItemsCheck, missing: List<OrderItem>): String {
    val order = check.reference?.trim()?.takeIf { it.isNotEmpty() }?.let { "pedido #$it" } ?: "pedido"
    return "Faltou item no $order (${check.customerName}): ${missing.joinToString(", ") { it.line }}.".take(MAX_CHAT_LENGTH)
}

/** The question shown when "entregue" comes from too far: who the delivery is for and how far the phone was. */
data class FarPrompt(val customerName: String, val meters: Int)

/**
 * "Código de entrega do iFood": [sending] while iFood checks it; [error] why the last try failed;
 * [cleared] goes up each time the digits must be erased (a wrong code), so the card starts over.
 */
data class CodePrompt(
    val deliveryId: String,
    val customerName: String,
    /** The store's code (the customer's last 4 phone digits), checked by the database, not by iFood. */
    val storeCode: Boolean = false,
    val sending: Boolean = false,
    val error: String? = null,
    val cleared: Int = 0,
)

/**
 * The side menu. [Home] follows the courier's moment: invite, stores, line or route.
 * The others are looked at off the street and never change the shift.
 */
enum class Section(val label: String) {
    Home("Início"),
    Stores("Estabelecimentos"),
    Earnings("Ganhos"),
    Profile("Meu cadastro"),
    Alerts("Avisos e permissões"),
    Help("Ajuda"),
    Feedback("Relatar erro ou sugestão"),
}

/** What the courier tells the RPM. The names are the server's. */
enum class FeedbackKind(val label: String, val hint: String) {
    ERROR("Erro", "O que você estava fazendo e o que apareceu na tela?"),
    IDEA("Sugestão", "O que ajudaria no seu dia de entregas?"),
}
const val MAX_FEEDBACK_LENGTH = 1000
data class FeedbackStatus(val sending: Boolean = false, val sent: Boolean = false, val error: String? = null)

/** A customer conversation whose delivery ended (delivered, cancelled or back to the store). */
const val CUSTOMER_CHAT_CLOSED = "A entrega terminou. A mensagem não foi enviada."

/** Stops still to deliver: the items list stays open only for one of them. */
private val OPEN_STOPS = setOf("NEXT", "ON_ROUTE")

/** The route closed on the way back without a swipe: the server saw the courier at the store by GPS. */
const val ARRIVED_BY_GPS = "Chegada na loja registrada pela localização. Você voltou para a fila."

/**
 * The courier's shift and route. Reads every [refreshMillis] while the screen is shown and the app is in
 * the foreground, right after each command and right after a live signal ([LiveNudges]). No background work.
 */
class WorkController(
    private val repository: CourierWorkRepository,
    private val scope: CoroutineScope,
    private val onExpired: () -> Unit,
    private val refreshMillis: Long = 15_000,
    /** The account was erased on the server: sign out of this phone and say so. */
    private val onAccountDeleted: () -> Unit = {},
    /** Deliveries swiped with no signal; one per process, shared with the shift service. */
    private val outbox: DeliveryOutbox = DeliveryOutbox(MemoryPendingStorage()),
    mapFiles: MapFiles = MemoryMapFiles(),
) {
    /** The route's still maps, asked for by the screen that shows them. */
    val maps = RouteMaps(repository, mapFiles)
    private val mutable = MutableStateFlow(WorkState())
    val state = mutable.asStateFlow()
    private val reads = Mutex()
    private var polling: Job? = null
    private var foreground = true
    private var shown = false
    /** Request ids of commands that may have reached the server; reused on retry so nothing is applied twice. */
    private val requestIds = mutableMapOf<String, String>()

    fun setForeground(value: Boolean) { foreground = value; sync(); presence() }
    fun setShown(value: Boolean) { shown = value; sync() }
    private fun sync() {
        if (foreground && shown) {
            if (polling?.isActive != true) polling = scope.launch {
                // The shift service's live signal cuts the wait short (same nudge for both).
                while (isActive) { val seen = LiveNudges.count.value; load(); LiveNudges.await(seen, refreshMillis) }
            }
            checkInvite()
        } else { polling?.cancel(); polling = null }
    }

    fun refresh() { scope.launch { load() } }
    /** A new account starts from an empty screen. An invite that arrived before signing in waits for it. */
    fun clear() {
        requestIds.clear(); retrying?.cancel(); mutable.value = WorkState(invite = keptInvite())
        scope.launch { maps.keepOnly(null) }
    }

    // ------------------------------------------------------------ chat with the store

    private val sending = mutableSetOf<String>()
    private var retrying: Job? = null

    /**
     * The conversations button on the top line. On the street it opens on "Clientes", unless only the
     * store has something new; off the street it is the store's conversation.
     */
    fun openConversations() {
        val state = mutable.value
        if (state.hasCustomers && !(state.storeUnread > 0 && state.customerUnread == 0)) openCustomers() else openChat()
    }
    /** Opens the conversation and reads it; it is read again with every read of the screen while open. */
    fun openChat() {
        // From the notification the app may still be reading its first screen: it opens, and closes if no shift.
        val home = mutable.value.home
        if (home != null && home.shift == null) return
        mutable.update { it.copy(chatOpen = true, chatFailed = false, customerChatId = null, customerList = false,
            chat = it.chat?.takeIf { _ -> it.customerChatId == null }) }
        presence()
        scope.launch { loadChat() }
    }
    /** "Clientes": the route's customers, each with what they sent unseen. */
    fun openCustomers() {
        if (!mutable.value.hasCustomers) { openChat(); return }
        mutable.update { it.copy(chatOpen = true, chatFailed = false, customerChatId = null, customerList = true,
            chat = it.chat?.takeIf { _ -> it.customerChatId == null }) }
        presence()
    }
    /** Opens the conversation with the customer of a stop on the street, read like the store's. */
    fun openCustomerChat(deliveryId: String) {
        mutable.update { it.copy(chatOpen = true, chatFailed = false, customerChatId = deliveryId, customerList = false,
            chat = it.chat?.takeIf { c -> c.shiftId == deliveryId }) }
        presence()
        scope.launch { loadChat() }
    }
    /** "‹ Voltar": from a customer back to the list of customers; otherwise out of the conversations. */
    fun backFromChat() {
        if (mutable.value.customerChatId != null && mutable.value.hasCustomers) openCustomers() else closeChat()
    }
    fun closeChat() {
        mutable.update { it.copy(chatOpen = false, customerChatId = null, customerList = false,
            chat = it.chat?.takeIf { _ -> it.customerChatId == null }) }
        presence()
    }
    /** The shift service rings for a store message only when the conversation is not on screen. */
    private fun presence() { ChatPresence.open = foreground && mutable.value.chatOpen }

    private suspend fun loadChat() {
        val customer = mutable.value.customerChatId
        // The list of customers reads nothing more than the home read: each conversation opens on its own.
        if (customer == null && mutable.value.customerList) return
        try {
            val view = if (customer != null) repository.customerChat(customer) else repository.chat()
            // The courier switched conversations while this one was read.
            if (mutable.value.customerChatId != customer) return
            mutable.update { it.copy(chat = view, chatFailed = false, outbox = settleOutgoing(it.outbox, view)) }
            // On screen: the customer's messages are seen, and their page shows two ticks.
            if (customer != null && view != null && view.unread > 0 && mutable.value.chatOpen && foreground) {
                repository.markCustomerChatRead(customer)
                mutable.update { state -> state.copy(
                    chat = state.chat?.takeIf { it.shiftId == customer }?.copy(unread = 0) ?: state.chat,
                    home = state.home?.let { h -> h.copy(customerChats = h.customerChats.map { c ->
                        if (c.deliveryId == customer) c.copy(unread = 0) else c }) }) }
                return
            }
            // On screen: the store's messages are seen, and the store gets two ticks.
            if (customer == null && view != null && view.unread > 0 && mutable.value.chatOpen && !mutable.value.customerList && foreground) {
                repository.markChatRead(view.shiftId)
                mutable.update { state -> state.copy(
                    chat = state.chat?.takeIf { it.shiftId == view.shiftId }?.copy(unread = 0) ?: state.chat,
                    home = state.home?.let { h -> h.copy(chat = h.chat?.copy(unread = 0)) }) }
            }
        } catch (error: CancellationException) { throw error }
        catch (error: WorkProblem) {
            if (error.expired) { expire(); return }
            mutable.update { it.copy(chatFailed = true) }
        } catch (_: Exception) { mutable.update { it.copy(chatFailed = true) } }
    }

    // ------------------------------------------------------------ the order's items at the door

    /**
     * "Ver itens do pedido": the list again, any time on the street. A look on the way does not count as
     * the check at the door: the list still opens alone on arrival.
     */
    fun showItems(stop: Stop) {
        if (stop.items.isEmpty()) return
        mutable.update { it.copy(itemsCheck = ItemsCheck(stop.deliveryId, stop.customerName, stop.reference, stop.items)) }
    }
    /** "Conferi com o cliente": at the door it counts as checked and the swipe to deliver is next. */
    fun closeItems() = mutable.update {
        val id = it.itemsCheck?.deliveryId
        it.copy(itemsCheck = null, itemsChecked = if (id != null && atTheDoor(it, id)) it.itemsChecked + id else it.itemsChecked)
    }
    /** Back: the list closes, nothing checked. */
    fun hideItems() = mutable.update { it.copy(itemsCheck = null) }
    /** The courier reached this stop's door (or the server does not track arrivals). */
    private fun atTheDoor(state: WorkState, deliveryId: String): Boolean =
        state.home?.route?.stops?.find { s -> s.deliveryId == deliveryId }?.let { s -> !s.arrivalKnown || s.arrivedAt != null } == true
    /**
     * An order with items is delivered only after it was checked with the customer: the swipe (or the
     * iFood code) opens the list first. True when the list opened instead.
     */
    private fun needsCheck(stop: Stop): Boolean {
        if (stop.items.isEmpty() || stop.deliveryId in mutable.value.itemsChecked) return false
        mutable.update { it.copy(itemsCheck = ItemsCheck(stop.deliveryId, stop.customerName, stop.reference, stop.items),
            itemsSeen = it.itemsSeen + stop.deliveryId, message = null, notice = null) }
        return true
    }
    /**
     * "Faltou item": an occurrence for the store, which sends what was missing in another order or refunds
     * the customer. The courier delivers the rest and goes on; he never waits for the decision. Without
     * internet (or an older server) the store still hears it, in the conversation, which retries by itself.
     */
    fun reportMissing(missing: List<OrderItem>) {
        val check = mutable.value.itemsCheck ?: return
        val routeId = mutable.value.home?.route?.routeId ?: return
        if (missing.isEmpty()) return
        val list = missing.joinToString(", ") { m -> m.line }
        mutable.update { it.copy(itemsCheck = null, itemsChecked = it.itemsChecked + check.deliveryId,
            message = null, notice = "Avisando a loja: faltou $list.") }
        scope.launch {
            try {
                repository.reportMissingItems(UUID.randomUUID().toString(), routeId, check.deliveryId, missing)
                mutable.update { it.copy(notice = "Loja avisada: faltou $list. Entregue o resto e siga a rota.") }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                when {
                    error.expired -> expire()
                    error.code == "RPM_ISSUE_CLOSED" || error.code == "RPM_ROUTE_NOT_FOUND" || error.code == "RPM_DELIVERY_STATE" ->
                        mutable.update { it.copy(notice = null, message = error.safeMessage) }
                    else -> missingByChat(check, missing, list)
                }
            } catch (_: Exception) { missingByChat(check, missing, list) }
        }
    }
    private suspend fun missingByChat(check: ItemsCheck, missing: List<OrderItem>, list: String) {
        val shiftId = mutable.value.home?.shift?.shiftId
        if (shiftId == null) { mutable.update { it.copy(notice = null, message = WorkCopy.GENERIC) }; return }
        val message = Outgoing(shiftId, UUID.randomUUID().toString(), missingMessage(check, missing), System.currentTimeMillis())
        mutable.update { it.copy(outbox = it.outbox + message, notice = "Loja avisada na conversa: faltou $list. Entregue o resto e siga a rota.") }
        deliver(message)
    }

    /** Shows the message at once with the clock; it becomes ✓ when the server has it. */
    fun sendChat(text: String) {
        val body = text.trim().take(MAX_CHAT_LENGTH)
        val customer = mutable.value.customerChatId
        val target = customer ?: mutable.value.chat?.shiftId ?: mutable.value.home?.shift?.shiftId ?: return
        if (body.isEmpty()) return
        val message = Outgoing(target, UUID.randomUUID().toString(), body, System.currentTimeMillis(), customer = customer != null)
        mutable.update { it.copy(outbox = it.outbox + message) }
        scope.launch { deliver(message) }
    }
    fun retryChat(clientId: String) {
        val message = mutable.value.outbox.find { it.clientId == clientId } ?: return
        val again = message.copy(failed = null)
        mutable.update { it.copy(outbox = it.outbox.map { m -> if (m.clientId == clientId) again else m }) }
        scope.launch { deliver(again) }
    }
    fun discardChat(clientId: String) = mutable.update { it.copy(outbox = it.outbox.filterNot { m -> m.clientId == clientId }) }

    private suspend fun deliver(message: Outgoing) {
        if (!synchronized(sending) { sending.add(message.clientId) }) return
        try {
            val saved = if (message.customer) repository.sendCustomerMessage(message.shiftId, message.body, message.clientId)
                else repository.sendMessage(message.shiftId, message.body, message.clientId)
            mutable.update { state ->
                val view = state.chat?.takeIf { it.shiftId == message.shiftId && it.messages.none { m -> m.clientId == saved.clientId } }
                state.copy(outbox = state.outbox.filterNot { it.clientId == message.clientId },
                    chat = view?.copy(messages = view.messages + saved) ?: state.chat)
            }
            // The customer's browser rings now, not on the next 30 s dispatch of the route.
            if (message.customer) mutable.value.home?.route?.routeId?.let { routeId -> scope.launch { ringCustomer(routeId) } }
        } catch (error: CancellationException) { throw error }
        catch (error: WorkProblem) {
            if (error.expired) { expire(); return }
            val refusal = if (message.customer && error.code == "RPM_CHAT_CLOSED") CUSTOMER_CHAT_CLOSED else chatRefusal(error)
            if (refusal == null) retryLater()
            else mutable.update { it.copy(outbox = it.outbox.map { m -> if (m.clientId == message.clientId) m.copy(failed = refusal) else m }) }
        } catch (_: Exception) {
            mutable.update { it.copy(outbox = it.outbox.map { m -> if (m.clientId == message.clientId) m.copy(failed = WorkCopy.GENERIC) else m }) }
        } finally { synchronized(sending) { sending.remove(message.clientId) } }
    }

    private suspend fun ringCustomer(routeId: String) {
        try { repository.notifyCustomers(routeId) }
        catch (error: CancellationException) { throw error }
        catch (_: Exception) { /* The shift service's next dispatch sends it. */ }
    }

    /** No internet: the waiting messages go again every 10 s (same client id), until none waits. */
    private fun retryLater() {
        if (retrying?.isActive == true) return
        retrying = scope.launch {
            while (isActive) {
                delay(CHAT_RETRY_MS)
                val waiting = mutable.value.outbox.filter { it.failed == null }
                if (waiting.isEmpty()) break
                waiting.forEach { deliver(it) }
            }
        }
    }
    private fun flushOutbox() {
        mutable.value.outbox.filter { it.failed == null }.forEach { scope.launch { deliver(it) } }
    }

    // ------------------------------------------------------------ store invites

    /** In memory only: never in the UI state, saved state or logs. */
    private var inviteCode: String? = null
    private fun keptInvite() = inviteCode?.let { InviteCard(InvitePhase.Waiting) }

    /** An invite code (already normalized). It is checked as soon as the courier's day is on screen. */
    fun receiveInvite(code: String) {
        inviteCode = code
        // The invite card lives on Início: a QR Code read from anywhere lands there.
        mutable.update { it.copy(invite = InviteCard(InvitePhase.Waiting), section = Section.Home) }
        if (foreground && shown) checkInvite()
    }
    fun dismissInvite() { inviteCode = null; mutable.update { it.copy(invite = null) } }
    /** After a dropped connection or a completed profile. */
    fun retryInvite() {
        if (inviteCode == null || mutable.value.invite?.retry != true) return
        mutable.update { it.copy(invite = InviteCard(InvitePhase.Waiting)) }
        checkInvite()
    }

    private fun checkInvite() {
        val code = inviteCode ?: return
        if (mutable.value.invite?.phase != InvitePhase.Waiting) return
        mutable.update { it.copy(invite = InviteCard(InvitePhase.Checking)) }
        scope.launch {
            val card = try {
                val check = repository.inspectInvite(code)
                when {
                    !check.ok -> InviteCard(InvitePhase.Failed, message = InviteCopy.refusal(check.reason))
                    !check.registered -> InviteCard(InvitePhase.Failed, check.restaurantName, InviteCopy.refusal("profile_required"), retry = true)
                    else -> InviteCard(InvitePhase.Ready, check.restaurantName)
                }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                if (error.expired) { expire(); return@launch }
                InviteCard(InvitePhase.Failed, message = error.safeMessage, retry = true)
            } catch (_: Exception) { InviteCard(InvitePhase.Failed, message = WorkCopy.GENERIC, retry = true) }
            // A newer invite replaced this one while it was being checked.
            if (inviteCode == code) mutable.update { it.copy(invite = card) }
        }
    }

    /** Sends the request to the invite's store. Approved in the panel, the store then shows up here. */
    fun requestLink() {
        val code = inviteCode ?: return
        val card = mutable.value.invite ?: return
        if (card.phase != InvitePhase.Ready || mutable.value.busy) return
        mutable.update { it.copy(busy = true, message = null, notice = null, invite = card.copy(phase = InvitePhase.Sending, message = null)) }
        scope.launch {
            var expired = false
            try {
                val result = repository.requestMembership(code)
                if (result.ok) {
                    inviteCode = null
                    mutable.update { it.copy(invite = null, notice = InviteCopy.requested(card.restaurantName ?: "a loja", result.status)) }
                } else {
                    val retry = result.reason == "profile_required"
                    if (!retry) inviteCode = null
                    mutable.update { it.copy(invite = card.copy(phase = InvitePhase.Failed, message = InviteCopy.refusal(result.reason), retry = retry)) }
                }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                expired = error.expired
                // Nothing was confirmed: the same request can be sent again (the server never doubles it).
                if (!expired) mutable.update { it.copy(invite = card.copy(phase = InvitePhase.Ready, message = error.safeMessage)) }
            } catch (_: Exception) {
                mutable.update { it.copy(invite = card.copy(phase = InvitePhase.Ready, message = WorkCopy.GENERIC)) }
            } finally { mutable.update { it.copy(busy = false) } }
            if (expired) expire() else load(afterCommand = true)
        }
    }
    fun inform(message: String) = mutable.update { it.copy(message = message, notice = null) }

    /** Opens the history and reads it then; nothing about past days is read before that. */
    fun openHistory() {
        mutable.update { it.copy(section = Section.Earnings) }
        loadHistory()
    }
    fun closeHistory() = show(Section.Home)

    /**
     * "Rota pronta para retirada" woke the phone: the route with its swipe to start, whatever was open before
     * (a conversation, another part of the menu). The screen closes the day's summary and the menu too.
     */
    fun showRoute() {
        closeChat()
        show(Section.Home)
        mutable.update { it.copy(routeCalls = it.routeCalls + 1) }
    }

    /** Opens a part of the side menu. Ganhos reads the history each time it opens. */
    fun show(section: Section) {
        if (section == Section.Earnings) openHistory()
        else mutable.update { it.copy(section = section) }
        if (section == Section.Profile) loadPhoto()
        // A new message each time it opens; one still being sent keeps its place.
        if (section == Section.Feedback && !mutable.value.feedback.sending) mutable.update { it.copy(feedback = FeedbackStatus()) }
    }

    /** The message being sent and its request id: the same text again, after a lost answer, is saved once. */
    private var feedbackRequest: Pair<String, String>? = null

    fun sendFeedback(kind: FeedbackKind, text: String, context: String) {
        val message = text.trim()
        if (mutable.value.feedback.sending || message.length < 3) return
        val key = "${kind.name}:$message"
        val requestId = feedbackRequest?.takeIf { it.first == key }?.second ?: UUID.randomUUID().toString()
        feedbackRequest = key to requestId
        mutable.update { it.copy(feedback = FeedbackStatus(sending = true)) }
        scope.launch {
            try {
                repository.sendFeedback(requestId, kind, message, context)
                feedbackRequest = null
                mutable.update { it.copy(feedback = FeedbackStatus(sent = true)) }
                try { repository.notifyPlatform() }
                catch (error: CancellationException) { throw error }
                catch (_: Exception) { /* The message is saved: it shows in the RPM's panel anyway. */ }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                mutable.update { it.copy(feedback = FeedbackStatus(error = error.safeMessage)) }
                if (error.expired) expire()
            } catch (_: Exception) { mutable.update { it.copy(feedback = FeedbackStatus(error = WorkCopy.GENERIC)) } }
        }
    }
    fun newFeedback() = mutable.update { it.copy(feedback = FeedbackStatus()) }

    /** Reads the courier's own photo each time Meu cadastro opens. A failure just leaves the initials. */
    fun loadPhoto() {
        if (mutable.value.photoLoading || mutable.value.photoSaving) return
        mutable.update { it.copy(photoLoading = true) }
        scope.launch {
            try {
                val photo = repository.photo()
                mutable.update { it.copy(photo = photo, photoLoading = false) }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                mutable.update { it.copy(photoLoading = false) }
                if (error.expired) expire()
            } catch (_: Exception) { mutable.update { it.copy(photoLoading = false) } }
        }
    }

    /**
     * Sends a new photo. [read] turns the picked image into a square JPEG off the main thread;
     * null means the image could not be opened.
     */
    fun savePhoto(read: suspend () -> ByteArray?) {
        if (mutable.value.photoSaving) return
        mutable.update { it.copy(photoSaving = true, message = null, notice = null) }
        scope.launch {
            try {
                val jpeg = read() ?: throw WorkProblem.refused("PHOTO_UNREADABLE")
                repository.savePhoto(jpeg)
                mutable.update { it.copy(photo = jpeg, photoSaving = false, notice = "Foto salva. As lojas em que você trabalha já veem a nova foto.") }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                mutable.update { it.copy(photoSaving = false) }
                if (error.expired) expire() else mutable.update { it.copy(message = error.safeMessage) }
            } catch (_: Exception) {
                mutable.update { it.copy(photoSaving = false, message = WorkCopy.forCode("PHOTO_UNREADABLE")) }
            }
        }
    }

    fun removePhoto() {
        if (mutable.value.photoSaving) return
        mutable.update { it.copy(photoSaving = true, message = null, notice = null) }
        scope.launch {
            try {
                repository.removePhoto()
                mutable.update { it.copy(photo = null, photoSaving = false, notice = "Foto removida.") }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                mutable.update { it.copy(photoSaving = false) }
                if (error.expired) expire() else mutable.update { it.copy(message = error.safeMessage) }
            } catch (_: Exception) {
                mutable.update { it.copy(photoSaving = false, message = WorkCopy.GENERIC) }
            }
        }
    }

    /** Reads the last 30 days, each time the history opens or the courier retries. */
    fun loadHistory() {
        if (mutable.value.historyLoading) return
        mutable.update { it.copy(historyLoading = true, historyError = null) }
        scope.launch {
            try {
                val days = repository.history(30)
                mutable.update { it.copy(history = days, historyLoading = false) }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                if (error.expired) { expire(); return@launch }
                mutable.update { it.copy(historyLoading = false, historyError = error.safeMessage) }
            } catch (_: Exception) {
                mutable.update { it.copy(historyLoading = false, historyError = WorkCopy.GENERIC) }
            }
        }
    }

    fun requestShift(store: Store) = act("Turno pedido em ${store.name}. Aguarde a loja aprovar.") {
        repository.requestShift(store.restaurantId)
    }
    fun endShift(shift: Shift) = act(if (shift.status == "PENDING") "Pedido de turno cancelado." else "Turno encerrado.") {
        repository.endShift(shift.shiftId)
    }
    fun startRoute(route: CourierRoute) = act("Rota iniciada. Boa entrega!") {
        repository.startRoute(route.routeId, route.version)
        notifyCustomers(route.routeId)
    }
    /**
     * Far from the address the server holds the delivery and the courier is asked in [WorkState.farPrompt];
     * confirming sends the same request again with [confirmFar], and the store sees the distance.
     */
    fun completeDelivery(route: CourierRoute, stop: Stop, position: GpsPoint? = null, confirmFar: Boolean = false) {
        if (needsCheck(stop)) return
        act("Entrega concluída.", onRefused = { problem ->
            if (problem.code != WorkProblem.FAR_FROM_ADDRESS || confirmFar) false
            else {
                farContext = Triple(route, stop, position)
                mutable.update { it.copy(farPrompt = FarPrompt(stop.customerName, problem.meters ?: 0)) }
                true
            }
        }) {
            val key = "complete:${stop.deliveryId}"
            val id = requestIds.getOrPut(key) { UUID.randomUUID().toString() }
            try {
                repository.completeDelivery(id, route.routeId, stop.deliveryId, position, confirmFar)
            } catch (error: WorkProblem) {
                // No signal: it waits on the phone and goes by itself (iFood's code needs iFood, so not those).
                if (!error.network || stop.codeRequired) throw error
                // Far from the address the courier still decides now, as the server would ask.
                farFromAddress(stop, position)?.takeIf { !confirmFar }?.let { meters ->
                    throw WorkProblem(WorkCopy.far(WorkProblem.FAR_FROM_ADDRESS, meters), WorkProblem.FAR_FROM_ADDRESS, meters)
                }
                outbox.add(PendingDelivery(id, route.routeId, stop.deliveryId, stop.customerName, position, confirmFar))
                requestIds.remove(key)
                showPending(PENDING_SAVED)
                return@act
            }
            requestIds.remove(key)
            // The next customer is now first in line: "você é o próximo".
            notifyCustomers(route.routeId)
        }
    }

    /** The route with what waits on the phone already delivered, and how many wait. */
    private fun showPending(notice: String? = null) = mutable.update {
        val waiting = outbox.pending.value
        it.copy(home = it.home?.let { home -> withPending(home, waiting) }, pendingDeliveries = waiting.size,
            notice = notice ?: it.notice)
    }

    /** With the internet back, what waited on the phone goes first, so the read that follows already has it. */
    private suspend fun sendPending(): Boolean {
        if (outbox.pending.value.isEmpty()) return false
        val routes = outbox.flush(repository)
        routes.forEach { notifyCustomers(it) }
        return routes.isNotEmpty()
    }

    /** "Cheguei" at the next customer's door, when the GPS did not see it (wrong pin, weak signal). */
    fun markArrived(route: CourierRoute, stop: Stop) {
        if (stop.arrivedAt != null || !stop.arrivalKnown) return
        // No banner: the line over the swipe already says it, with the time.
        act(null) {
            repository.markArrived(route.routeId, stop.deliveryId)
            // "O entregador chegou" to the customer's browser now, not at the next dispatch.
            notifyCustomers(route.routeId)
        }
    }

    /**
     * "Ir agora" on a retry in the list of the route: it becomes the current stop, and the customers and the
     * store see the change. What waits on the phone goes first: the server must know those stops are done.
     */
    fun goNow(route: CourierRoute, stop: Stop) = act("Agora: ${stop.customerName}. Depois, a rota continua de onde parou.") {
        try {
            sendPending()
            if (outbox.pending.value.isNotEmpty()) throw WorkProblem.network()
            repository.goToRetryNow(route.routeId, stop.deliveryId)
        } catch (error: WorkProblem) {
            throw if (error.network) WorkProblem(WorkCopy.GO_NOW_OFFLINE, error.code) else error
        }
        notifyCustomers(route.routeId)
    }

    private var farContext: Triple<CourierRoute, Stop, GpsPoint?>? = null
    /** "Confirmar mesmo assim": the same request, now accepted far away and flagged for the store. */
    fun confirmFarDelivery() {
        val (route, stop, position) = farContext ?: return
        farContext = null
        mutable.update { it.copy(farPrompt = null) }
        completeDelivery(route, stop, position, confirmFar = true)
    }
    fun cancelFarDelivery() { farContext = null; mutable.update { it.copy(farPrompt = null) } }
    /** "Digitar código de entrega": opens the card for the stop the courier is at. */
    fun openDeliveryCode(stop: Stop) {
        if (mutable.value.busy || !stop.codeRequired || needsCheck(stop)) return
        mutable.update { it.copy(codePrompt = CodePrompt(stop.deliveryId, stop.customerName, stop.storeCode), message = null, notice = null) }
    }
    /** "Cancelar": back to the route, nothing marked. Not while iFood is checking. */
    fun cancelDeliveryCode() {
        if (mutable.value.codePrompt?.sending == true) return
        mutable.update { it.copy(codePrompt = null) }
    }

    /**
     * "Confirmar": iFood checks the 4 digits; when they match the delivery is completed. A wrong code keeps
     * the card open and erases the digits; no answer keeps the digits for another try. The same request
     * id as "Entregue" is reused until it works, so a lost answer never completes twice.
     */
    fun submitDeliveryCode(code: String, position: GpsPoint? = null) {
        val prompt = mutable.value.codePrompt ?: return
        if (mutable.value.busy || prompt.sending || code.length != 4 || !code.all(Char::isDigit)) return
        mutable.update { it.copy(busy = true, codePrompt = prompt.copy(sending = true, error = null)) }
        scope.launch {
            val key = "complete:${prompt.deliveryId}"
            val requestId = requestIds.getOrPut(key) { UUID.randomUUID().toString() }
            var expired = false
            var done = false
            try {
                if (prompt.storeCode) {
                    val routeId = mutable.value.home?.route?.routeId ?: throw WorkProblem.fromServer("RPM_ROUTE_NOT_FOUND")
                    repository.completeWithStoreCode(requestId, routeId, prompt.deliveryId, code, position)
                } else repository.verifyDeliveryCode(requestId, prompt.deliveryId, code, position)
                requestIds.remove(key)
                done = true
                mutable.update { it.copy(codePrompt = null, notice = "Entrega concluída.") }
                mutable.value.home?.route?.routeId?.let(::notifyCustomers)
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                expired = error.expired
                mutable.update {
                    when {
                        expired -> it
                        error.code == IFOOD_CODE_WRONG -> it.copy(codePrompt = prompt.copy(error = error.safeMessage, cleared = prompt.cleared + 1))
                        // The stop changed (cancelled, too many tries…): back to the route, which says why.
                        error.code in CODE_CARD_CLOSERS -> { done = true; it.copy(codePrompt = null, message = error.safeMessage) }
                        // Anything else (no answer, iFood refused, departure still on its way…): inside the card,
                        // the digits kept, for another try.
                        else -> it.copy(codePrompt = prompt.copy(error = error.safeMessage))
                    }
                }
            } catch (_: Exception) {
                mutable.update { it.copy(codePrompt = prompt.copy(error = WorkCopy.GENERIC)) }
            } finally { mutable.update { it.copy(busy = false) } }
            if (expired) expire() else if (done) load(afterCommand = true)
        }
    }

    fun reportFailure(route: CourierRoute, stop: Stop, reason: FailureReason, notes: String) =
        act("Ocorrência enviada. A loja decide o que fazer com este pedido.") {
            once("failure:${stop.deliveryId}:${stop.attempts}") {
                repository.reportFailure(it, route.routeId, stop.deliveryId, reason, notes)
            }
            notifyCustomers(route.routeId)
        }

    /** Asks the server to send what the route queued ("saiu", "próximo"). Never blocks the route. */
    private fun notifyCustomers(routeId: String) {
        scope.launch {
            try { repository.notifyCustomers(routeId) }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) { /* The store can resend; the route goes on. */ }
        }
    }
    /**
     * "Excluir minha conta", after the courier confirmed. A refusal (shift open, store login) stays on screen;
     * success ends everything here: no more reads, the session goes, and the sign-in screen says why.
     */
    fun deleteAccount() {
        if (mutable.value.busy) return
        mutable.update { it.copy(busy = true, message = null, notice = null) }
        scope.launch {
            try {
                repository.deleteAccount()
                polling?.cancel(); polling = null
                requestIds.clear(); inviteCode = null
                mutable.value = WorkState()
                onAccountDeleted()
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                mutable.update { it.copy(busy = false) }
                if (error.expired) expire() else mutable.update { it.copy(message = error.safeMessage) }
            } catch (_: Exception) {
                mutable.update { it.copy(busy = false, message = WorkCopy.GENERIC) }
            }
        }
    }

    /** Far from the store the server refuses; the courier reads how far in [WorkState.message]. */
    fun arriveAtStore(route: CourierRoute, position: GpsPoint? = null) = act("Chegada registrada. Você voltou para a fila.") {
        repository.arriveAtStore(route.routeId, position)
    }

    /** Approved shift, on the way: the swipe "Cheguei na loja" puts the courier at the end of the line. */
    fun arriveForShift(position: GpsPoint? = null) = act("Chegada registrada. Você entrou na fila.") {
        repository.arriveForShift(position)
    }

    /**
     * The swipes "Cheguei" as the screen calls them: [locate] asks the phone where it is (a few seconds, the
     * button shows busy meanwhile). Without an answer nothing is sent: the server would refuse it anyway,
     * and the courier reads to turn the location on, or ask the store to mark the arrival.
     */
    fun arriveAtStore(route: CourierRoute, locate: suspend () -> GpsPoint?) = act("Chegada registrada. Você voltou para a fila.") {
        repository.arriveAtStore(route.routeId, locate() ?: throw WorkProblem.refused(POSITION_REQUIRED))
    }
    fun arriveForShift(locate: suspend () -> GpsPoint?) = act("Chegada registrada. Você entrou na fila.") {
        repository.arriveForShift(locate() ?: throw WorkProblem.refused(POSITION_REQUIRED))
    }

    private suspend fun once(key: String, command: suspend (String) -> Unit) {
        val id = requestIds.getOrPut(key) { UUID.randomUUID().toString() }
        command(id)
        requestIds.remove(key)
    }

    /** [afterCommand]: the read that follows a command keeps its notice or refusal on screen. */
    private suspend fun load(afterCommand: Boolean = false) = reads.withLock {
        try {
            val pendingSent = sendPending()
            var home = repository.home()
            // Waiting for the store to decide an occurrence on the last stop: let the server close it once
            // its deadline passes (the route then heads back). Best effort; the next read tries again.
            val waiting = home.route?.takeIf { it.status == "ON_ROUTE" && it.nextDeliveryId == null }
            if (waiting != null) {
                val settled = try { repository.settleRoute(waiting.routeId); true }
                    catch (error: CancellationException) { throw error }
                    catch (_: Exception) { false }
                if (settled) home = repository.home()
            }
            // Deliveries still waiting on the phone (a refused one comes back as the server has it).
            val onPhone = outbox.pending.value
            val refused = outbox.takeRefusals()
            val shown = withPending(home, onPhone)
            // The shift is over (or another began): the conversation closes; the store keeps it until "Fechar o dia".
            val chatGoes = shown.shift == null
            // The route ended: its customer conversations close too (the store reads them until "Fechar o dia").
            val customerId = mutable.value.customerChatId
            val customerGoes = customerId != null && shown.customerChats.none { it.deliveryId == customerId }
            // Off the street the conversations are the store's again.
            val listGoes = shown.customerChats.isEmpty()
            mutable.update {
                // Once the store changes something, an older notice or refusal no longer describes the screen.
                val stale = it.home == null || (!afterCommand && shown != it.home)
                // On the way back the route closed without a swipe: the GPS saw the courier at the store.
                val arrivedByGps = !afterCommand && it.home?.route?.status == "RETURNING" &&
                    shown.route?.routeId != it.home?.route?.routeId
                // The card belongs to the stop the courier is at; once it is not the next one, it closes.
                val prompt = it.codePrompt?.takeIf { p -> p.sending || shown.route?.nextDeliveryId == p.deliveryId }
                // At the door (swipe or GPS), the order's items open once, to check with the customer.
                val next = shown.route?.next
                val due = next?.takeIf { s -> s.arrivedAt != null && s.items.isNotEmpty() && s.deliveryId !in it.itemsSeen }
                val check = due?.let { s -> ItemsCheck(s.deliveryId, s.customerName, s.reference, s.items) }
                    ?: it.itemsCheck?.takeIf { c -> shown.route?.stops?.any { s -> s.deliveryId == c.deliveryId && s.status in OPEN_STOPS } == true }
                it.copy(home = shown, loading = false, offline = false, codePrompt = prompt,
                    itemsCheck = check, itemsSeen = if (due != null) it.itemsSeen + due.deliveryId else it.itemsSeen,
                    chatOpen = it.chatOpen && !chatGoes, chat = if (chatGoes || customerGoes) null else it.chat,
                    customerChatId = if (chatGoes || customerGoes) null else it.customerChatId,
                    customerList = !chatGoes && !listGoes && (it.customerList || (customerGoes && it.chatOpen)),
                    outbox = if (chatGoes) emptyList()
                        else it.outbox.filterNot { m -> m.customer && shown.customerChats.none { c -> c.deliveryId == m.shiftId } },
                    pendingDeliveries = onPhone.size,
                    message = if (refused.isNotEmpty()) refused.joinToString("\n") else if (stale) null else it.message,
                    notice = if (arrivedByGps) ARRIVED_BY_GPS else if (pendingSent && refused.isEmpty()) PENDING_SENT
                        else if (stale) null else it.notice)
            }
            if (chatGoes) presence()
            maps.keepOnly(shown.route?.routeId)
            // The internet is back: what waited goes now. Open, the conversation is read again.
            flushOutbox()
            if (mutable.value.chatOpen) loadChat()
        } catch (error: CancellationException) { throw error }
        catch (error: WorkProblem) {
            if (error.expired) { expire(); return@withLock }
            mutable.update {
                // With a screen already shown, a dropped connection keeps it and says so.
                if (error.network && it.home != null) it.copy(loading = false, offline = true)
                else it.copy(loading = false, message = error.safeMessage)
            }
        } catch (_: Exception) {
            mutable.update { it.copy(loading = false, message = WorkCopy.GENERIC) }
        }
    }

    /** [onRefused]: a refusal the caller turns into its own screen (true) instead of a message. */
    private fun act(success: String?, onRefused: (WorkProblem) -> Boolean = { false }, command: suspend () -> Unit) {
        if (mutable.value.busy) return
        mutable.update { it.copy(busy = true, message = null, notice = null) }
        scope.launch {
            var expired = false
            try {
                command()
                // A command may say something else itself (a delivery kept on the phone).
                mutable.update { it.copy(notice = it.notice ?: success) }
            } catch (error: CancellationException) { throw error }
            catch (error: WorkProblem) {
                expired = error.expired
                if (!expired && !onRefused(error)) mutable.update { it.copy(message = error.safeMessage) }
            } catch (_: Exception) {
                mutable.update { it.copy(message = WorkCopy.GENERIC) }
            } finally { mutable.update { it.copy(busy = false) } }
            if (expired) expire() else load(afterCommand = true)
        }
    }

    private fun expire() {
        polling?.cancel(); polling = null
        retrying?.cancel(); retrying = null
        mutable.value = WorkState(invite = keptInvite())
        onExpired()
    }
}
