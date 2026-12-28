package com.rpmdelivery.courier.work

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

private val Brazil: Locale = Locale.forLanguageTag("pt-BR")
private val DayAndMonth: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM", Brazil)
private fun date(day: String): LocalDate? = runCatching { LocalDate.parse(day) }.getOrNull()

/** One day of the week's chart, all its stores together. */
data class WeekBar(val day: String, val weekday: String, val number: Int, val totalCents: Int)

/** The days of [history] in the last [count], today included. */
fun lastDays(history: List<HistoryDay>, count: Int, today: LocalDate): List<HistoryDay> {
    val first = today.minusDays(count - 1L)
    return history.filter { day -> date(day.day)?.let { it >= first } == true }
}

/** The last seven days in order, today last; a day without earnings keeps its place with nothing in it. */
fun weekBars(history: List<HistoryDay>, today: LocalDate): List<WeekBar> = (6L downTo 0L).map { back ->
    val day = today.minusDays(back)
    WeekBar(day.toString(), day.dayOfWeek.getDisplayName(TextStyle.SHORT, Brazil).trimEnd('.'), day.dayOfMonth,
        history.filter { it.day == day.toString() }.sumOf { it.totalCents })
}

/** "Hoje, 28/12", "Domingo, 27/12". */
fun dayTitle(day: String, today: LocalDate): String {
    val date = date(day) ?: return day
    val name = if (date == today) "Hoje" else date.dayOfWeek.getDisplayName(TextStyle.FULL, Brazil).removeSuffix("-feira").replaceFirstChar { it.titlecase(Brazil) }
    return "$name, ${date.format(DayAndMonth)}"
}

/**
 * "Esperando há 18 min", from when the courier entered the line. A wait of half a day or more is not one
 * to count (a line left open overnight): the hour says it better. Null without the time.
 */
fun waitingText(since: String?, now: Instant, zone: ZoneId = ZoneId.systemDefault()): String? {
    val start = since?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return null
    val minutes = Duration.between(start, now).toMinutes()
    return when {
        minutes < 1 -> "Você acabou de chegar"
        minutes < 60 -> "Esperando há $minutes min"
        minutes < 12 * 60 -> "Esperando há ${minutes / 60} h" + (if (minutes % 60 > 0) " ${minutes % 60} min" else "")
        else -> "Na fila desde ${clockTime(since, zone)}"
    }
}
