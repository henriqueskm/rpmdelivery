package com.rpmdelivery.courier.work

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/** The courier's deadline countdown: the same minutes and colors as the store's panel. */
class CountdownTest {
    private val zone = ZoneId.of("America/Sao_Paulo")
    private val deadline = "2026-12-02T19:40:00-03:00"
    private fun at(time: String) = Instant.parse("2026-12-02T${time}Z")
    private fun clock(time: String) = countdown(deadline, at(time), zone)!!

    @Test fun plentyOfTimeIsGreenAndRoundsUp() {
        // 22:15:30Z is 19:15:30 local: 24.5 minutes left, shown as 25.
        assertEquals(Countdown("Faltam 25 min", "até 19:40", DeadlineTone.ON_TIME), clock("22:15:30"))
        assertEquals(Countdown("Faltam 1h15", "até 19:40", DeadlineTone.ON_TIME), clock("21:25:00"))
        assertEquals("Faltam 2h · até 19:40", clock("20:40:00").text)
    }

    @Test fun tenMinutesTurnsOrangeAndFiveTurnsRed() {
        assertEquals(DeadlineTone.ON_TIME, clock("22:29:59").tone)
        assertEquals(Countdown("Faltam 10 min", "até 19:40", DeadlineTone.NEAR), clock("22:30:00"))
        assertEquals(DeadlineTone.NEAR, clock("22:34:59").tone)
        assertEquals(Countdown("Faltam 5 min", "até 19:40", DeadlineTone.CRITICAL), clock("22:35:00"))
        assertEquals("Faltam 1 min · até 19:40", clock("22:39:59").text)
    }

    @Test fun pastTheDeadlineSaysHowLate() {
        assertEquals(Countdown("Atrasado agora", "era até 19:40", DeadlineTone.LATE), clock("22:40:00"))
        assertEquals("Atrasado agora · era até 19:40", clock("22:40:59").text)
        assertEquals(Countdown("Atrasado 3 min", "era até 19:40", DeadlineTone.LATE), clock("22:43:10"))
        assertEquals("Atrasado 2h05 · era até 19:40", countdown(deadline, Instant.parse("2026-12-03T00:45:00Z"), zone)!!.text)
        // A stale order from another day does not count hundreds of hours.
        assertEquals("Atrasado 1 dia · era até 19:40", countdown(deadline, Instant.parse("2026-12-04T10:00:00Z"), zone)!!.text)
        assertEquals("Atrasado 3 dias", countdown(deadline, Instant.parse("2026-12-06T10:00:00Z"), zone)!!.left)
    }

    @Test fun noDeadlineOrAnUnreadableOneShowsNothing() {
        assertNull(countdown(null, at("22:00:00"), zone))
        assertNull(countdown("amanhã", at("22:00:00"), zone))
    }
}
