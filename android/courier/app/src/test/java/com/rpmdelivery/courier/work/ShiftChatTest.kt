package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.time.ZoneId

@OptIn(ExperimentalCoroutinesApi::class)
class ShiftChatTest {
    private val fake = FakeWork()
    private val zone = ZoneId.of("America/Sao_Paulo")

    @Test fun theServerAnswersAreReadAsSent() {
        val home = parseHome(Json.parseToJsonElement(
            """{"stores":[],"shift":{"shiftId":"s-1","restaurantId":"r-1","status":"AVAILABLE"},"route":null,
               "chat":{"shiftId":"s-1","unread":2,"lastId":"m-2","lastBody":"Pode vir buscar"}}"""))
        assertEquals(ChatSummary("s-1", 2, "m-2", "Pode vir buscar"), home.chat)
        val older = parseHome(Json.parseToJsonElement("""{"stores":[],"shift":null,"route":null}"""))
        assertNull("an older server has no chat", older.chat)

        val view = parseChatView(Json.parseToJsonElement(
            """{"shiftId":"s-1","side":"COURIER","courierName":"Ana","storeName":"Cozinha da Vila","open":true,"unread":1,
               "messages":[{"id":"m-1","clientId":"c-1","from":"STORE","body":"Pedido pronto","sentAt":"2026-12-02T17:05:00Z","readAt":null},
                           {"id":"m-2","clientId":"c-2","from":"COURIER","body":"Ok","sentAt":"2026-12-02T17:06:00Z","readAt":"2026-12-02T17:07:00Z"}]}"""))!!
        assertEquals(listOf(true, false), view.messages.map { it.theirs })
        assertNull("no open shift, no conversation", parseChatView(Json.parseToJsonElement("null")))
        assertThrows(WorkProblem::class.java) {
            parseChatMessage(Json.parseToJsonElement("""{"id":"m","clientId":"c","from":"ADMIN","body":"x","sentAt":"t"}"""))
        }
    }

    @Test fun theCustomerConversationIsReadFromTheHomeAndTheDelivery() {
        val home = parseHome(Json.parseToJsonElement(
            """{"stores":[],"shift":null,"route":null,
               "customerChats":[{"deliveryId":"d-1","open":true,"unread":1,"lastId":"k-1","lastBody":"Já estou descendo"},
                                {"deliveryId":"d-2","open":false,"unread":0,"lastId":null,"lastBody":null}]}"""))
        assertEquals(listOf(CustomerChatSummary("d-1", true, 1, "k-1", "Já estou descendo"),
            CustomerChatSummary("d-2", false, 0, null, null)), home.customerChats)
        assertEquals("an older server has none", emptyList<CustomerChatSummary>(),
            parseHome(Json.parseToJsonElement("""{"stores":[],"shift":null,"route":null}""")).customerChats)

        val view = parseDeliveryChatView(Json.parseToJsonElement(
            """{"deliveryId":"d-1","side":"COURIER","courierName":"Ana","customerName":"Helena Prado","storeName":"Cozinha da Vila",
               "open":true,"unread":1,
               "messages":[{"id":"k-1","clientId":"c-1","from":"CUSTOMER","body":"Já estou descendo","sentAt":"2026-12-02T17:05:00Z","readAt":null},
                           {"id":"k-2","clientId":"c-2","from":"COURIER","body":"Cheguei","sentAt":"2026-12-02T17:06:00Z","readAt":null}]}"""))
        assertEquals("d-1", view.shiftId)
        assertEquals("the title is the customer", "Helena Prado", view.storeName)
        assertEquals(listOf(true, false), view.messages.map { it.theirs })
        assertThrows(WorkProblem::class.java) {
            parseDeliveryMessage(Json.parseToJsonElement("""{"id":"m","clientId":"c","from":"STORE","body":"x","sentAt":"t"}"""))
        }
        assertEquals("Vista pelo cliente", Tick.Read.label(customer = true))
        assertEquals("Vista pela loja", Tick.Read.label(customer = false))
    }

    @Test fun aNewCustomerMessageRingsOnceAndNotOnTheFirstRead() {
        val quiet = CourierHome(emptyList(), null, null, customerChats = listOf(CustomerChatSummary("d-1", true, 0, null, null)))
        val one = quiet.copy(customerChats = listOf(CustomerChatSummary("d-1", true, 1, "k-1", "Pode deixar na portaria")))
        assertNull("the first read compares with nothing", customerChatAlert(null, one))
        assertEquals("k-1", customerChatAlert(quiet, one)?.lastId)
        assertNull("the same message rings once", customerChatAlert(one, one))
        assertNull("seen: nothing rings", customerChatAlert(one, quiet))
    }

    @Test fun ridingMeansQuickRepliesOnly() {
        Motion.record(8f, atMillis = 1_000)
        assertTrue("30 km/h a moment ago", Motion.moving(now = 3_000))
        assertFalse("an old reading says nothing", Motion.moving(now = 30_000))
        Motion.record(0.5f, atMillis = 40_000)
        assertFalse("walking to the door", Motion.moving(now = 41_000))
        Motion.record(0f, atMillis = 0)
    }

    @Test fun ticksClockForWaitingOneForSentTwoForSeen() {
        val view = ChatView("s-1", "Cozinha da Vila", true, 0, listOf(
            ChatMessage("m-1", "c-1", true, "Pedido pronto", "2026-12-02T17:05:00Z", null),
            ChatMessage("m-2", "c-2", false, "Estou chegando", "2026-12-02T17:06:00Z", "2026-12-02T17:07:00Z"),
            ChatMessage("m-3", "c-3", false, "Trânsito", "2026-12-02T17:08:00Z", null)))
        val outbox = listOf(Outgoing("s-1", "c-3", "Trânsito", 1), Outgoing("s-1", "c-9", "Ok", 2),
            Outgoing("s-1", "c-10", "Cliente não atende", 3, failed = "O turno terminou. A mensagem não foi enviada."))
        val lines = chatLines(view, outbox, zone)
        assertEquals(listOf(null, Tick.Read, Tick.Sent, Tick.Pending, Tick.Failed), lines.map { it.tick })
        assertEquals("the server already has c-3: shown once", 5, lines.size)
        assertEquals("14:05", lines[0].time)
        assertEquals(listOf("c-9", "c-10"), settleOutgoing(outbox, view).map { it.clientId })
        assertNull("no answer keeps the clock", chatRefusal(WorkProblem.network()))
        assertEquals("Muitas mensagens seguidas. Espere um pouco e tente de novo.",
            chatRefusal(WorkProblem.fromServer("RPM_CHAT_TOO_FAST")))
    }

    @Test fun aNewStoreMessageRingsOnceAndNotOnTheFirstRead() {
        val shift = Shift("s-1", "r-1", "Cozinha da Vila", "AVAILABLE", 1)
        val quiet = CourierHome(emptyList(), shift, null, chat = ChatSummary("s-1", 0, null, null))
        val one = quiet.copy(chat = ChatSummary("s-1", 1, "m-1", "Pode vir buscar"))
        assertNull("the first read compares with nothing", chatAlert(null, one))
        assertEquals("m-1", chatAlert(quiet, one)?.lastId)
        assertNull("the same message rings once", chatAlert(one, one))
        assertEquals("m-2", chatAlert(one, quiet.copy(chat = ChatSummary("s-1", 2, "m-2", "Aguarde")))?.lastId)
        assertNull("seen: nothing to ring", chatAlert(one, quiet))
    }

    @Test fun theCourierTalksToTheStoreEvenWithoutInternet() = runTest {
        val work = WorkController(fake, this, onExpired = { }, refreshMillis = 3_600_000)
        fake.requestShift("r-1"); fake.approve()
        fake.storeSays("Pode vir buscar")
        work.refresh(); advanceUntilIdle()
        assertEquals("the badge on Loja", 1, work.state.value.chatUnread)

        // Opening it reads the conversation and marks the store's message as seen.
        work.openChat(); advanceUntilIdle()
        assertTrue(work.state.value.chatOpen)
        assertEquals("Pode vir buscar", work.state.value.chat!!.messages.single().body)
        assertTrue(fake.calls.contains("mark_shift_chat_read"))
        assertNotNull(fake.messages.single().readAt)
        assertEquals(0, work.state.value.chatUnread)

        // A quick reply goes at once: one tick; the store reads it, two ticks on the next read.
        work.sendChat("Estou chegando"); advanceUntilIdle()
        assertEquals(Tick.Sent, chatLines(work.state.value.chat, work.state.value.outbox).last().tick)
        fake.storeReads()
        work.refresh(); advanceUntilIdle()
        assertEquals(Tick.Read, chatLines(work.state.value.chat, work.state.value.outbox).last().tick)

        // No internet: the clock, then it goes by itself with the same client id.
        fake.offline = true
        work.sendChat("  Trânsito  "); runCurrent()
        val waiting = chatLines(work.state.value.chat, work.state.value.outbox).last()
        assertEquals(Tick.Pending, waiting.tick)
        assertEquals("Trânsito", waiting.body)
        fake.offline = false
        advanceTimeBy(CHAT_RETRY_MS + 1); runCurrent()
        assertTrue(work.state.value.outbox.isEmpty())
        assertEquals(1, fake.messages.count { it.body == "Trânsito" })
        assertEquals(Tick.Sent, chatLines(work.state.value.chat, work.state.value.outbox).last().tick)

        // The shift ended: refused, said why, and it can be dropped.
        fake.chatOpen = false
        work.sendChat("Ok"); advanceUntilIdle()
        val refused = chatLines(work.state.value.chat, work.state.value.outbox).last()
        assertEquals(Tick.Failed, refused.tick)
        assertEquals("O turno terminou. A mensagem não foi enviada.", refused.failed)
        work.discardChat(refused.key)
        assertTrue(work.state.value.outbox.isEmpty())

        // The store ends the shift: the conversation closes.
        fake.closeDay()
        work.refresh(); advanceUntilIdle()
        assertFalse(work.state.value.chatOpen)
        assertNull(work.state.value.chat)
    }

    @Test fun aReleasedRouteWakesThePhoneOnTheRouteNotOnTheConversation() = runTest {
        val work = WorkController(fake, this, onExpired = { }, refreshMillis = 3_600_000)
        fake.requestShift("r-1"); fake.approve()
        work.refresh(); advanceUntilIdle()
        work.show(Section.Profile)
        work.openChat(); advanceUntilIdle()
        assertTrue(work.state.value.chatOpen)

        // The screen was locked on the conversation; "Rota pronta para retirada" turns it on.
        work.showRoute(); advanceUntilIdle()
        assertFalse("the route, with its swipe to start", work.state.value.chatOpen)
        assertEquals(Section.Home, work.state.value.section)
        assertEquals("the screen closes the summary and the menu", 1, work.state.value.routeCalls)
        assertFalse(ChatPresence.open)
    }

    @Test fun noShiftNoChat() = runTest {
        val work = WorkController(fake, this, onExpired = { }, refreshMillis = 3_600_000)
        work.refresh(); advanceUntilIdle()
        work.openChat(); advanceUntilIdle()
        assertFalse(work.state.value.chatOpen)
        assertEquals(0, work.state.value.chatUnread)
    }
}
