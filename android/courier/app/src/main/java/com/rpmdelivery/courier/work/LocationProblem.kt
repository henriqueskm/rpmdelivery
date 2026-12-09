package com.rpmdelivery.courier.work

/**
 * Why the route's GPS cannot reach the store and the customer. Phone test 2026-12-08: the phone's location
 * switch was off in the middle of a delivery and the app said nothing. Only matters on the street
 * (ON_ROUTE and RETURNING): in line, nothing is read.
 */
enum class LocationProblem {
    /** The app was never allowed (or the permission was taken back in the settings). */
    NO_PERMISSION,
    /** The phone's own "Localização" switch is off: no app gets a position. */
    SWITCHED_OFF,
}

/** Permission first: with it missing, turning the switch on still gives the app nothing. */
fun locationProblem(permitted: Boolean, enabled: Boolean): LocationProblem? = when {
    !permitted -> LocationProblem.NO_PERMISSION
    !enabled -> LocationProblem.SWITCHED_OFF
    else -> null
}

/** The words the courier reads, on the screen and on the phone's notification. */
object LocationCopy {
    fun title(problem: LocationProblem) = when (problem) {
        LocationProblem.SWITCHED_OFF -> "Sua localização está desligada"
        LocationProblem.NO_PERMISSION -> "O app está sem acesso à localização"
    }

    fun text(problem: LocationProblem) = when (problem) {
        LocationProblem.SWITCHED_OFF ->
            "Você está em rota: a loja e o cliente não veem você no mapa e o cliente não é avisado quando você chegar. Ligue a localização do celular."
        LocationProblem.NO_PERMISSION ->
            "Você está em rota: a loja e o cliente não veem você no mapa e o cliente não é avisado quando você chegar. Permita a localização \"durante o uso do app\"."
    }

    fun action(problem: LocationProblem) = when (problem) {
        LocationProblem.SWITCHED_OFF -> "Ligar localização"
        LocationProblem.NO_PERMISSION -> "Permitir localização"
    }

    /** The persistent shift line on the street. */
    fun ongoing(problem: LocationProblem) = when (problem) {
        LocationProblem.SWITCHED_OFF -> " · localização desligada"
        LocationProblem.NO_PERMISSION -> " · sem acesso à localização"
    }
}

/**
 * Whether the phone should ring about the location now: at once when it goes off (or changes reason), and
 * again every [everyMs] while it stays off, so a phone in the pocket is not left silent for the whole route.
 */
fun locationReminderDue(problem: LocationProblem?, rung: LocationProblem?, lastRingAt: Long, now: Long,
    everyMs: Long = LOCATION_REMINDER_MS): Boolean = when {
    problem == null -> false
    problem != rung -> true
    else -> now - lastRingAt >= everyMs
}

/** Two minutes: often enough that it is not missed, rare enough that it is not noise. */
const val LOCATION_REMINDER_MS = 2 * 60_000L

/** What the store was told about the location of a route: [problem] null means it works. */
data class LocationReport(val routeId: String, val problem: LocationProblem?)

/**
 * What to tell the store now, or null when it already knows. Off the street ([routeId] null) nothing goes: the
 * panel only shows routes on the street. The first time on each route it says so even when the location works,
 * which clears an "off" left by an app that was closed before telling the store it came back.
 */
fun locationReportDue(routeId: String?, problem: LocationProblem?, told: LocationReport?): LocationReport? {
    if (routeId == null) return null
    val now = LocationReport(routeId, problem)
    return now.takeIf { it != told }
}
