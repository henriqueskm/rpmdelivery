package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.ui.components.BigValue
import com.rpmdelivery.courier.ui.components.FoldingLine
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.GroupDivider
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.Secondary
import com.rpmdelivery.courier.ui.components.Segment
import com.rpmdelivery.courier.ui.components.Segments
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.work.HistoryDay
import com.rpmdelivery.courier.work.WeekBar
import com.rpmdelivery.courier.work.WorkState
import com.rpmdelivery.courier.work.dayTitle
import com.rpmdelivery.courier.work.lastDays
import com.rpmdelivery.courier.work.reais
import com.rpmdelivery.courier.work.weekBars
import java.time.LocalDate

private const val WEEK = 7
private const val MONTH = 30

/** "Ganhos": the total of the last 7 or 30 days, the week in bars, and each day opening its encosta and deliveries. */
@Composable
internal fun HistoryContent(state: WorkState, onBack: () -> Unit, onRetry: () -> Unit) {
    val history = state.history
    val today = remember(history) { LocalDate.now() }
    var period by rememberSaveable { mutableIntStateOf(WEEK) }
    Page("Ganhos", onBack, help = "Valores pelas taxas da loja: encosta uma vez por dia e só entregas concluídas. O pagamento é combinado com a loja.") {
        when {
            history == null && state.historyError != null -> {
                Text(state.historyError, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                Secondary("Tentar novamente", state.historyLoading, onClick = onRetry)
            }
            history == null -> Text("Carregando seus ganhos…")
            else -> {
                Segments(listOf(Segment("7 dias"), Segment("30 dias")), if (period == WEEK) 0 else 1) { period = if (it == 0) WEEK else MONTH }
                Earned(if (period == WEEK) lastDays(history, WEEK, today) else history, history, period, today)
            }
        }
    }
}

@Composable
private fun Earned(days: List<HistoryDay>, history: List<HistoryDay>, period: Int, today: LocalDate) {
    // The last day with earnings starts open: today, on a working day.
    var open by rememberSaveable { mutableStateOf(days.firstOrNull()?.day) }
    Column(Modifier.padding(horizontal = 4.dp).semantics(mergeDescendants = true) { }) {
        BigValue(reais(days.sumOf { it.totalCents }))
        Text("${entregasTotal(days.sumOf { it.deliveries })} em $period dias", fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (period == WEEK) Bars(weekBars(history, today), open) { open = it }
    if (days.isEmpty()) Text("Nenhum ganho nos últimos $period dias.", fontSize = 16.sp, modifier = Modifier.padding(4.dp))
    else Group {
        days.forEachIndexed { index, day ->
            if (index > 0) GroupDivider()
            FoldingLine(dayTitle(day.day, today), "${entregasTotal(day.deliveries)} · ${day.restaurantName}", open = open == day.day,
                value = reais(day.totalCents), onToggle = { open = if (open == day.day) null else day.day }) {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    DayLine("Encosta", reais(day.shiftFeeCents))
                    DayLine("Entregas", reais(day.deliveryFeesCents))
                }
            }
        }
    }
}

internal fun entregasTotal(count: Int) = if (count == 1) "1 entrega" else "$count entregas"

/** The last seven days side by side. The chosen one is orange with its value over it, and opens in the list below. */
@Composable
private fun Bars(week: List<WeekBar>, chosen: String?, onChoose: (String) -> Unit) {
    val most = week.maxOf { it.totalCents }.coerceAtLeast(1)
    // Fixed heights, so the labels keep to them: the values are also in the list, in the phone's font size.
    val label = with(LocalDensity.current) { 13.dp.toSp() }
    val labelLine = with(LocalDensity.current) { 17.dp.toSp() }
    Row(Modifier.fillMaxWidth().height(176.dp).selectableGroup()) {
        week.forEach { bar ->
            val on = bar.day == chosen
            val worked = bar.totalCents > 0
            val ink = MaterialTheme.colorScheme.onSurface
            val muted = MaterialTheme.colorScheme.onSurfaceVariant
            Column(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(12.dp))
                .selectable(selected = on, enabled = worked, role = Role.Tab, onClick = { onChoose(bar.day) })
                .clearAndSetSemantics { contentDescription = "${bar.weekday} ${bar.number}: ${if (worked) reais(bar.totalCents) else "sem ganhos"}" },
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (on && worked) "R$ ${(bar.totalCents + 50) / 100}" else "", fontSize = label, lineHeight = labelLine, fontWeight = FontWeight.Bold,
                    maxLines = 1, softWrap = false, modifier = Modifier.height(24.dp).wrapContentWidth(unbounded = true))
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                    Box(Modifier.width(26.dp).fillMaxHeight((bar.totalCents.toFloat() / most).coerceAtLeast(0.025f))
                        .background(if (on && worked) CoralFill else muted.copy(alpha = 0.45f), RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp)))
                }
                GroupDivider()
                Text("${bar.weekday}\n${bar.number}", fontSize = label, lineHeight = labelLine, textAlign = TextAlign.Center,
                    fontWeight = if (on) FontWeight.Bold else FontWeight.Normal, color = if (on) ink else muted, modifier = Modifier.padding(vertical = 6.dp))
            }
        }
    }
}
