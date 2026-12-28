package com.rpmdelivery.courier.work

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EarningsTest {
    private val today = LocalDate.parse("2026-12-28")
    private fun day(date: String, total: Int, store: String = "Cozinha da Vila") = HistoryDay(date, store, 1, 0, total, total)

    @Test fun theWeekHasSevenDaysInOrderWithTheStoresOfADayTogether() {
        val history = listOf(day("2026-12-28", 6800), day("2026-12-27", 4000), day("2026-12-27", 3000, "Pizzaria"), day("2026-12-21", 9900))
        val week = weekBars(history, today)
        assertEquals(listOf(22, 23, 24, 25, 26, 27, 28), week.map { it.number })
        assertEquals("ter", week.first().weekday)
        assertEquals(listOf(0, 0, 0, 0, 0, 7000, 6800), week.map { it.totalCents })
        assertEquals(listOf("2026-12-28", "2026-12-27", "2026-12-27"), lastDays(history, 7, today).map { it.day })
    }

    @Test fun eachDayHasItsNameAndTodayIsHoje() {
        assertEquals("Hoje, 28/12", dayTitle("2026-12-28", today))
        assertEquals("Domingo, 27/12", dayTitle("2026-12-27", today))
        assertEquals("Sexta, 25/12", dayTitle("2026-12-25", today))
        assertEquals("a date this app cannot read shows as it came", "ontem", dayTitle("ontem", today))
    }

    @Test fun theWaitIsSaidInMinutesThenHoursAndALongOneByTheClock() {
        val since = Instant.parse("2026-12-28T20:00:00Z")
        fun after(minutes: Long) = waitingText(since.toString(), since.plusSeconds(minutes * 60), ZoneId.of("America/Sao_Paulo"))
        assertEquals("Você acabou de chegar", after(0))
        assertEquals("Esperando há 18 min", after(18))
        assertEquals("Esperando há 1 h 5 min", after(65))
        assertEquals("Na fila desde 17:00", after(13 * 60))
        assertNull("older servers do not say when", waitingText(null, since))
    }
}
