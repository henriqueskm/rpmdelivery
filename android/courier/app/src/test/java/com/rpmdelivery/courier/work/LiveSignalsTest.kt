package com.rpmdelivery.courier.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

/** The live signal: Realtime's join, heartbeats, token renewal, signals and reconnection, with a fake socket. */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveSignalsTest {
    private val user = "33333333-3333-4333-8333-333333333333"
    private fun token(sub: String, n: Int = 1): String {
        val body = Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"$sub","n":$n}""".toByteArray())
        return "h.$body.s"
    }

    private class FakeSocket(val events: LiveSocketEvents) : LiveSocket {
        val sent = mutableListOf<JsonObject>()
        var closed = false
        override fun send(text: String): Boolean { sent += Json.parseToJsonElement(text).jsonObject; return true }
        override fun close() { closed = true }
        fun events(name: String) = sent.filter { it["event"]!!.jsonPrimitive.content == name }
    }

    private class Connector : LiveConnector {
        val sockets = mutableListOf<FakeSocket>()
        val urls = mutableListOf<String>()
        override fun open(url: String, events: LiveSocketEvents): LiveSocket { urls += url; return FakeSocket(events).also { sockets += it } }
    }

    private fun TestScope.start(connector: Connector, access: () -> LiveAccess?, signals: MutableList<Unit>) =
        LiveSignals("wss://x/realtime/v1/websocket?vsn=1.0.0", { access() }, { signals += Unit }, backgroundScope, connector, heartbeatMillis = 25_000)
            .also { it.start(); runCurrent() }

    private fun reply(topic: String, ref: String, status: String) =
        """{"topic":"$topic","event":"phx_reply","payload":{"status":"$status","response":{}},"ref":"$ref"}"""

    @Test fun joinsItsOwnPrivateTopicAndEachChangeIsASignal() = runTest {
        val connector = Connector(); val signals = mutableListOf<Unit>()
        start(connector, { LiveAccess(user, token(user)) }, signals)
        val socket = connector.sockets.single()
        socket.events.opened(); runCurrent()
        val join = socket.events("phx_join").single()
        assertEquals("realtime:courier:$user", join["topic"]!!.jsonPrimitive.content)
        val payload = join["payload"]!!.jsonObject
        assertEquals("true", payload["config"]!!.jsonObject["private"]!!.jsonPrimitive.content)
        assertEquals(token(user), payload["access_token"]!!.jsonPrimitive.content)

        socket.events.message(reply("realtime:courier:$user", "1", "ok")); runCurrent()
        assertEquals("joining reads whatever changed while away", 1, signals.size)
        socket.events.message("""{"topic":"realtime:courier:$user","event":"broadcast","payload":{"type":"broadcast","event":"changed","payload":{}},"ref":null}""")
        runCurrent()
        assertEquals(2, signals.size)
        // Another topic, garbage or a presence message: nothing.
        socket.events.message("""{"topic":"realtime:courier:outro","event":"broadcast","payload":{},"ref":null}""")
        socket.events.message("not json")
        socket.events.message("""{"topic":"realtime:courier:$user","event":"presence_state","payload":{},"ref":null}""")
        runCurrent()
        assertEquals(2, signals.size)
        assertFalse(socket.closed)
    }

    @Test fun heartbeatsKeepItAliveAndARenewedTokenIsPassedOn() = runTest {
        val connector = Connector(); val signals = mutableListOf<Unit>()
        var current = LiveAccess(user, token(user, 1))
        start(connector, { current }, signals)
        val socket = connector.sockets.single()
        socket.events.opened(); runCurrent()
        socket.events.message(reply("realtime:courier:$user", "1", "ok")); runCurrent()

        current = LiveAccess(user, token(user, 2))
        advanceTimeBy(25_001); runCurrent()
        val beat = socket.events("heartbeat").single()
        assertEquals("phoenix", beat["topic"]!!.jsonPrimitive.content)
        assertEquals(token(user, 2), socket.events("access_token").single()["payload"]!!.jsonObject["access_token"]!!.jsonPrimitive.content)

        // Answered: keeps going. Unanswered at the next beat: the connection is dropped and made again.
        socket.events.message("""{"topic":"phoenix","event":"phx_reply","payload":{"status":"ok","response":{}},"ref":"${beat["ref"]!!.jsonPrimitive.content}"}""")
        advanceTimeBy(25_001); runCurrent()
        assertFalse(socket.closed)
        advanceTimeBy(25_001); runCurrent()
        assertTrue(socket.closed)
        advanceTimeBy(2_001); runCurrent()
        assertEquals(2, connector.sockets.size)
    }

    @Test fun refusedOrDroppedItConnectsAgainLaterAndSignedOutItWaits() = runTest {
        val connector = Connector(); val signals = mutableListOf<Unit>()
        var current: LiveAccess? = LiveAccess(user, token(user))
        start(connector, { current }, signals)
        val first = connector.sockets.single()
        first.events.opened(); runCurrent()
        first.events.message(reply("realtime:courier:$user", "1", "error")); runCurrent()
        assertTrue("a refused join closes the socket", first.closed)
        assertTrue(signals.isEmpty())

        advanceTimeBy(2_001); runCurrent()
        val second = connector.sockets[1]
        second.events.opened(); runCurrent()
        second.events.message(reply("realtime:courier:$user", "1", "ok")); runCurrent()
        assertEquals(1, signals.size)
        current = null
        second.events.closed(); runCurrent()
        assertTrue(second.closed)
        advanceTimeBy(120_000); runCurrent()
        assertEquals("signed out: no new connection", 2, connector.sockets.size)
    }

    @Test fun stopClosesTheSocket() = runTest {
        val connector = Connector()
        val live = start(connector, { LiveAccess(user, token(user)) }, mutableListOf())
        connector.sockets.single().events.opened(); runCurrent()
        live.stop(); runCurrent()
        assertTrue(connector.sockets.single().closed)
        advanceTimeBy(120_000); runCurrent()
        assertEquals(1, connector.sockets.size)
    }

    @Test fun endpointAndUserIdComeFromTheProjectAndTheToken() {
        assertEquals("wss://abc.supabase.co/realtime/v1/websocket?apikey=sb_publishable_x%2By&vsn=1.0.0",
            LiveSignals.endpoint("https://abc.supabase.co/", "sb_publishable_x+y"))
        assertEquals(user, LiveSignals.userIdOf(token(user)))
        assertNull(LiveSignals.userIdOf("garbage"))
    }

    @Test fun aNudgeCutsTheWaitShort() = runTest {
        val seen = LiveNudges.count.value
        var done = false
        backgroundScope.launch { LiveNudges.await(seen, 60_000); done = true }
        advanceTimeBy(1_000); runCurrent()
        assertFalse(done)
        LiveNudges.nudge(); runCurrent()
        assertTrue(done)
    }
}
