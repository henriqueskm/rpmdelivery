package com.rpmdelivery.courier.work

/** In-memory courier server: follows the same transitions as the SQL commands, with synthetic data only. */
internal class FakeWork : CourierWorkRepository {
    val store = Store("r-1", "Cozinha da Vila", "ACTIVE")
    var home = CourierHome(listOf(store), null, null)
    val calls = mutableListOf<String>()
    val requestIds = mutableListOf<String>()
    var notified = 0
    private val failures = mutableMapOf<String, WorkProblem>()

    /** The next call named [name] fails once with [problem]. */
    fun failOnce(name: String, problem: WorkProblem) { failures[name] = problem }
    private fun record(name: String) {
        calls += name
        failures.remove(name)?.let { throw it }
    }

    // Store side, as the panel would do it.
    fun approve() { home = home.copy(shift = home.shift!!.copy(status = "AVAILABLE", queuePosition = 1)) }
    fun assign() {
        home = home.copy(shift = home.shift!!.copy(queuePosition = null), route = CourierRoute(
            routeId = "route-1", status = "PREPARING", version = 2, nextDeliveryId = null, pickupReleased = false,
            store = StoreContact("Cozinha da Vila", "+551130000000", "Rua da Loja, 10", -23.55, -46.63),
            stops = listOf(
                stop("d-1", 1, "Helena Prado", "Rua das Acácias, 55", notes = "Portão azul, tocar duas vezes", reference = "1048",
                    payment = StopPayment("CARD", 4590, null)),
                stop("d-2", 2, "Igor Nunes", "Avenida Paulista, 900", payment = StopPayment("CASH", 5290, 10000)),
            )))
    }
    fun release() { home = home.copy(route = home.route!!.copy(pickupReleased = true)) }
    /** "Fechar o dia" in the panel: the store ends the courier's shift. */
    fun closeDay() {
        val shift = home.shift!!
        home = home.copy(shift = null, shiftEndedByStore = ShiftEnded(shift.shiftId, shift.restaurantName, "2026-11-25T02:40:00+00:00"))
    }

    private fun stop(id: String, sequence: Int, name: String, address: String, notes: String? = null, reference: String? = null,
        payment: StopPayment? = null) =
        Stop(id, sequence, "ASSIGNED", false, name, address, "Apto 12", "Vila Mariana", reference, notes,
            -23.58, -46.64, "2026-11-14T15:30:00+00:00", 0, payment)

    private fun advance(route: CourierRoute, stops: List<Stop>): CourierRoute {
        val next = stops.filter { it.status == "ON_ROUTE" }.minWithOrNull(compareBy({ it.retryQueued }, { it.sequence }))
        return if (next == null) route.copy(status = "RETURNING", nextDeliveryId = null, stops = stops)
        else route.copy(nextDeliveryId = next.deliveryId, stops = stops.map { if (it == next) it.copy(status = "NEXT") else it })
    }
    private fun update(deliveryId: String, status: String) {
        val route = home.route!!
        home = home.copy(route = advance(route, route.stops.map {
            if (it.deliveryId == deliveryId) it.copy(status = status, attempts = it.attempts + 1) else it
        }))
    }

    /** What the server draws for each question; null: no image. [mapCalls]: "route" for each image, "live" for the large map. */
    var mapImage: (width: Int, height: Int, dark: Boolean) -> RouteMap? = { _, _, _ -> null }
    var liveAccess: LiveMapAccess? = LiveMapAccess("pk.test", "dark", "light")
    val mapCalls = mutableListOf<String>()
    override suspend fun routeMap(routeId: String, width: Int, height: Int, dark: Boolean): RouteMap? {
        mapCalls += "route"
        return mapImage(width, height, dark)
    }
    override suspend fun liveMap(routeId: String): LiveMapAccess? { mapCalls += "live"; return liveAccess }

    val feedback = mutableMapOf<String, String>()
    var platformNotified = 0
    override suspend fun sendFeedback(requestId: String, kind: FeedbackKind, message: String, context: String) {
        requestIds += requestId
        record("submit_feedback")
        feedback[requestId] = "$kind:$message"
    }
    override suspend fun notifyPlatform() { platformNotified++ }

    override suspend fun home(): CourierHome { record("home"); if (noSignal) throw WorkProblem.network(); return withCustomers(home) }
    /** No signal at all (a garage): reads and deliveries get no answer. */
    var noSignal = false
    /** Stops the store cancelled while the courier had no signal: the server refuses them. */
    val cancelledByStore = mutableSetOf<String>()
    var historyDays = listOf(
        HistoryDay("2026-11-14", "Cozinha da Vila", 3, 3000, 2100, 5100),
        HistoryDay("2026-11-13", "Cozinha da Vila", 5, 3000, 3500, 6500),
    )
    override suspend fun history(days: Int): List<HistoryDay> { record("history"); return historyDays }
    override suspend fun requestShift(restaurantId: String) {
        record("request_shift")
        home = home.copy(shift = Shift("shift-1", restaurantId, "Cozinha da Vila", "PENDING", null))
    }
    override suspend fun endShift(shiftId: String) { record("end_shift"); home = home.copy(shift = null) }
    override suspend fun startRoute(routeId: String, version: Int) {
        record("start_route:$version")
        val route = home.route!!
        if (!route.pickupReleased) throw WorkProblem.refused("RPM_PICKUP_NOT_RELEASED")
        home = home.copy(shift = home.shift!!.copy(status = "ON_ROUTE"),
            route = advance(route.copy(status = "ON_ROUTE"), route.stops.map { it.copy(status = "ON_ROUTE") }))
    }
    /** Meters between the phone and the next address (or the store), as the server would measure. */
    var farFromAddress: Int? = null
    var farFromStore: Int? = null
    val positions = mutableListOf<GpsPoint?>()
    override suspend fun completeDelivery(requestId: String, routeId: String, deliveryId: String, position: GpsPoint?, confirmFar: Boolean) {
        requestIds += requestId
        positions += position
        record("complete_delivery:$deliveryId${if (confirmFar) ":far" else ""}")
        if (noSignal) throw WorkProblem.network()
        if (deliveryId in cancelledByStore) throw WorkProblem.fromServer("RPM_DELIVERY_STATE")
        farFromAddress?.let { if (position != null && !confirmFar) throw WorkProblem.fromServer("RPM_FAR_FROM_ADDRESS $it") }
        update(deliveryId, "DELIVERED")
    }
    /** iFood's code for each stop that asked for one; [ifoodDown] answers nothing. */
    val deliveryCodes = mutableMapOf<String, String>()
    var ifoodDown = false
    val codesTyped = mutableListOf<String>()
    override suspend fun verifyDeliveryCode(requestId: String, deliveryId: String, code: String, position: GpsPoint?) {
        requestIds += requestId
        positions += position
        codesTyped += code
        record("ifood_delivery_code:$deliveryId")
        if (ifoodDown) throw WorkProblem.refused(IFOOD_UNAVAILABLE)
        if (deliveryCodes[deliveryId] != code) throw WorkProblem.refused(IFOOD_CODE_WRONG)
        update(deliveryId, "DELIVERED")
    }
    /** The store's code (customer's last 4 phone digits) for each stop that asks; wrong ones counted up to 10. */
    val storeCodes = mutableMapOf<String, String>()
    var storeCodeWrong = 0
    override suspend fun completeWithStoreCode(requestId: String, routeId: String, deliveryId: String, code: String, position: GpsPoint?) {
        requestIds += requestId
        positions += position
        codesTyped += code
        record("complete_delivery_with_code:$routeId:$deliveryId")
        if (noSignal) throw WorkProblem.network()
        if (storeCodes[deliveryId] == null) throw WorkProblem.fromServer("RPM_DELIVERY_CODE_NOT_REQUIRED")
        if (storeCodeWrong >= 10) throw WorkProblem.fromServer("RPM_DELIVERY_CODE_LOCKED")
        if (storeCodes[deliveryId] != code) { storeCodeWrong++; throw WorkProblem.refused(IFOOD_CODE_WRONG) }
        update(deliveryId, "DELIVERED")
    }
    override suspend fun reportFailure(requestId: String, routeId: String, deliveryId: String, reason: FailureReason, notes: String) {
        requestIds += requestId
        record("report_delivery_failure:$deliveryId:${reason.name}:$notes")
        update(deliveryId, "ATTEMPT_FAILED")
    }
    override suspend fun markArrived(routeId: String, deliveryId: String) {
        record("mark_arrived_at_customer:$deliveryId")
        val route = home.route!!
        if (route.stops.first { it.deliveryId == deliveryId }.status != "NEXT") throw WorkProblem.fromServer("RPM_DELIVERY_STATE")
        home = home.copy(route = route.copy(stops = route.stops.map {
            if (it.deliveryId == deliveryId) it.copy(arrivedAt = it.arrivedAt ?: "2026-11-14T15:20:00Z") else it
        }))
    }
    /** The store lets the courier try a failed stop again: after the others, as decide_delivery_failure does. */
    fun allowRetry(deliveryId: String) {
        val route = home.route!!
        val stops = route.stops.map { if (it.deliveryId == deliveryId) it.copy(status = "ON_ROUTE", retryQueued = true) else it }
        home = home.copy(route = if (route.nextDeliveryId == null) advance(route, stops) else route.copy(stops = stops))
    }
    override suspend fun goToRetryNow(routeId: String, deliveryId: String) {
        record("go_to_retry_now:$deliveryId")
        if (noSignal) throw WorkProblem.network()
        val route = home.route!!
        if (!canGoNow(route, route.stops.first { it.deliveryId == deliveryId })) throw WorkProblem.fromServer("RPM_DELIVERY_NOT_RETRY")
        home = home.copy(route = route.copy(nextDeliveryId = deliveryId, stops = route.stops.map {
            when {
                it.deliveryId == deliveryId -> it.copy(status = "NEXT")
                it.status == "NEXT" -> it.copy(status = "ON_ROUTE", arrivedAt = null)
                else -> it
            }
        }))
    }
    /** "Faltou item" reports the store received; [missingServerDown]: the call does not get through. */
    val missingReports = mutableListOf<Pair<String, List<OrderItem>>>()
    var missingServerDown = false
    var missingClosed = false
    override suspend fun reportMissingItems(requestId: String, routeId: String, deliveryId: String, items: List<OrderItem>) {
        requestIds += requestId
        record("report_missing_items:$deliveryId:${items.joinToString(", ") { it.line }}")
        if (missingServerDown) throw WorkProblem.network()
        if (missingClosed) throw WorkProblem.fromServer("RPM_ISSUE_CLOSED")
        missingReports += deliveryId to items
    }
    override suspend fun arriveAtStore(routeId: String, position: GpsPoint?) {
        record("arrive_at_store")
        farFromStore?.let { if (position != null) throw WorkProblem.fromServer("RPM_FAR_FROM_STORE $it") }
        home = home.copy(route = null, shift = home.shift!!.copy(status = "AVAILABLE", queuePosition = 2))
    }
    override suspend fun arriveForShift(position: GpsPoint?, auto: Boolean) {
        record(if (auto) "arrive_for_shift:auto" else "arrive_for_shift")
        farFromStore?.let { if (position != null && !auto) throw WorkProblem.fromServer("RPM_FAR_FROM_STORE $it") }
        home = home.copy(shift = home.shift!!.copy(onTheWay = false, queuePosition = 3))
    }
    val sentPoints = mutableListOf<GpsPoint>()
    override suspend fun recordLocations(routeId: String, points: List<GpsPoint>) {
        record("record_courier_locations")
        sentPoints += points
    }
    override suspend fun notifyCustomers(routeId: String) { notified++ }

    /** The store's decision deadline passed: the next settle sends the route back. */
    var deadlinePassed = false
    override suspend fun settleRoute(routeId: String) {
        record("settle_courier_route")
        val route = home.route ?: return
        if (!deadlinePassed || route.status != "ON_ROUTE" || route.nextDeliveryId != null) return
        home = home.copy(shift = home.shift?.copy(status = "RETURNING"), route = route.copy(status = "RETURNING",
            stops = route.stops.map { if (it.status == "ATTEMPT_FAILED") it.copy(status = "RETURN_TO_STORE") else it }))
    }

    // Store invites, as inspect_courier_invite / request_courier_membership answer them.
    val inviteCode = "0123456789abcdef0123"
    val invitingStore = Store("r-2", "Pizzaria do Bairro", "PENDING")
    var registered = true
    val inviteCodes = mutableListOf<String>()
    override suspend fun inspectInvite(code: String): InviteCheck {
        record("inspect_courier_invite"); inviteCodes += code
        return if (code != inviteCode) InviteCheck(false, "unavailable")
        else InviteCheck(true, restaurantName = invitingStore.name, registered = registered)
    }
    override suspend fun requestMembership(code: String): InviteRequest {
        record("request_courier_membership"); inviteCodes += code
        if (code != inviteCode) return InviteRequest(false, "unavailable")
        if (!registered) return InviteRequest(false, "profile_required")
        if (home.stores.none { it.restaurantId == invitingStore.restaurantId }) home = home.copy(stores = home.stores + invitingStore)
        return InviteRequest(true, status = home.stores.first { it.restaurantId == invitingStore.restaurantId }.linkStatus)
    }

    override suspend fun deleteAccount() {
        record("delete_account")
        if (home.shift != null) throw WorkProblem.refused("RPM_ACCOUNT_SHIFT_OPEN")
    }

    /** The photo in the bucket. */
    var photo: ByteArray? = null
    override suspend fun photo(): ByteArray? { record("photo"); return photo }
    override suspend fun savePhoto(jpeg: ByteArray) { record("save_photo"); photo = jpeg }
    override suspend fun removePhoto() { record("remove_photo"); photo = null }

    // The conversation with the store, as get_courier_chat / send_shift_message answer them.
    val messages = mutableListOf<ChatMessage>()
    var chatOpen = true
    /** No internet: every send fails with no answer. */
    var offline = false
    private var serial = 0
    fun storeSays(body: String) {
        messages += ChatMessage("m-${++serial}", "c-$serial", true, body, "2026-12-02T17:0$serial:00Z", null)
        syncChat()
    }
    /** The store opened the conversation: the courier's messages get two ticks. */
    fun storeReads() { messages.replaceAll { if (!it.theirs && it.readAt == null) it.copy(readAt = "2026-12-02T17:30:00Z") else it } }
    private fun syncChat() {
        val shift = home.shift ?: return
        val unread = messages.filter { it.theirs && it.readAt == null }
        home = home.copy(chat = ChatSummary(shift.shiftId, unread.size, unread.lastOrNull()?.id, unread.lastOrNull()?.body))
    }
    override suspend fun chat(): ChatView? {
        record("get_courier_chat")
        val shift = home.shift ?: return null
        return ChatView(shift.shiftId, "Cozinha da Vila", chatOpen, messages.count { it.theirs && it.readAt == null }, messages.toList())
    }
    override suspend fun sendMessage(shiftId: String, body: String, clientId: String): ChatMessage {
        record("send_shift_message:$body")
        if (offline) throw WorkProblem.network()
        if (!chatOpen) throw WorkProblem.fromServer("RPM_CHAT_CLOSED")
        messages.find { it.clientId == clientId }?.let { return it }
        val saved = ChatMessage("m-${++serial}", clientId, false, body, "2026-12-02T17:1$serial:00Z", null)
        messages += saved
        return saved
    }
    override suspend fun markChatRead(shiftId: String) {
        record("mark_shift_chat_read")
        messages.replaceAll { if (it.theirs && it.readAt == null) it.copy(readAt = "2026-12-02T17:20:00Z") else it }
        syncChat()
    }

    // The customers' conversations, as get_delivery_chat / send_delivery_message answer them. Only when
    // [customerChats] is on: the store's own orders on the street have one.
    var customerChats = false
    val customerMessages = mutableMapOf<String, MutableList<ChatMessage>>()
    fun customerSays(deliveryId: String, body: String) {
        customerMessages.getOrPut(deliveryId) { mutableListOf() } +=
            ChatMessage("k-${++serial}", "kc-$serial", true, body, "2026-12-02T17:4$serial:00Z", null)
    }
    fun customerReads(deliveryId: String) {
        customerMessages[deliveryId]?.replaceAll { if (!it.theirs && it.readAt == null) it.copy(readAt = "2026-12-02T17:50:00Z") else it }
    }
    private fun onStreet(stop: Stop) = stop.status == "ON_ROUTE" || stop.status == "NEXT"
    private fun withCustomers(home: CourierHome): CourierHome {
        val route = home.route?.takeIf { customerChats && (it.status == "ON_ROUTE" || it.status == "RETURNING") } ?: return home
        return home.copy(customerChats = route.stops.filter { onStreet(it) || customerMessages[it.deliveryId].orEmpty().isNotEmpty() }.map { stop ->
            val unread = customerMessages[stop.deliveryId].orEmpty().filter { it.theirs && it.readAt == null }
            CustomerChatSummary(stop.deliveryId, onStreet(stop), unread.size, unread.lastOrNull()?.id, unread.lastOrNull()?.body)
        })
    }
    override suspend fun customerChat(deliveryId: String): ChatView {
        record("get_delivery_chat")
        val stop = home.route!!.stops.first { it.deliveryId == deliveryId }
        val list = customerMessages[deliveryId].orEmpty()
        return ChatView(deliveryId, stop.customerName, onStreet(stop), list.count { it.theirs && it.readAt == null }, list.toList())
    }
    override suspend fun sendCustomerMessage(deliveryId: String, body: String, clientId: String): ChatMessage {
        record("send_delivery_message:$body")
        if (offline) throw WorkProblem.network()
        if (!onStreet(home.route!!.stops.first { it.deliveryId == deliveryId })) throw WorkProblem.fromServer("RPM_CHAT_CLOSED")
        val list = customerMessages.getOrPut(deliveryId) { mutableListOf() }
        list.find { it.clientId == clientId }?.let { return it }
        val saved = ChatMessage("k-${++serial}", clientId, false, body, "2026-12-02T17:5$serial:00Z", null)
        list += saved
        return saved
    }
    override suspend fun markCustomerChatRead(deliveryId: String) {
        record("mark_delivery_chat_read")
        customerMessages[deliveryId]?.replaceAll { if (it.theirs && it.readAt == null) it.copy(readAt = "2026-12-02T17:55:00Z") else it }
    }
}
