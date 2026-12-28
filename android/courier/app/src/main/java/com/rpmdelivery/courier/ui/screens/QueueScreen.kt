package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.Forward
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.IconTile
import com.rpmdelivery.courier.ui.components.Line
import com.rpmdelivery.courier.ui.components.MiniButton
import com.rpmdelivery.courier.ui.components.TileTone
import com.rpmdelivery.courier.ui.components.UpdateNotice
import com.rpmdelivery.courier.ui.components.tabular
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.SoftAmber
import com.rpmdelivery.courier.ui.theme.Stage
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.Today
import com.rpmdelivery.courier.work.WorkState
import com.rpmdelivery.courier.work.reais
import com.rpmdelivery.courier.work.waitingText
import java.time.Instant
import kotlinx.coroutines.delay

/** Início shows the line: at the store, no route yet. The top line then takes the color of the street. */
internal val WorkState.inLine: Boolean
    get() = section == Section.Home && home?.route == null && home?.shift?.let { it.status == "AVAILABLE" && !it.onTheWay } == true

private val SceneMin = 206.dp
private val SceneMax = 312.dp
private val StageShape = RoundedCornerShape(bottomStart = 28.dp, bottomEnd = 28.dp)

/**
 * Waiting in line, read from afar: the place in the big number, how many are ahead and since when; under it
 * the street in front of the store. Then whether the phone will ring, the day so far, and the way out.
 */
@Composable
internal fun QueueContent(state: WorkState, shift: Shift, actions: WorkActions) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val screen = maxHeight
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
            StageLayout(screen,
                top = { Place(shift) },
                scene = { QueueScene(shift.restaurantName, shift.queuePosition, Modifier.fillMaxSize().clip(StageShape)) },
                below = {
                    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        Column(Modifier.widthIn(max = 480.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Feedback(state)
                            state.invite?.let { InviteContent(it, state.busy, actions.invite) }
                            UpdateNotice(actions.update)
                            PhoneLine(actions)
                            state.home?.today?.let { TodayStrip(it, actions.openHistory) }
                            EndShift(shift, state.busy, actions)
                        }
                    }
                })
        }
    }
}

/**
 * The stage takes what the rest leaves of the [screen]: the drawing grows with it up to a point and stays
 * on the ground, and on a small phone it keeps its least height and the page scrolls.
 */
@Composable
private fun StageLayout(screen: Dp, top: @Composable () -> Unit, scene: @Composable () -> Unit, below: @Composable () -> Unit) {
    val sky = Stage.sky
    Layout(content = {
        Box(Modifier.background(sky, StageShape))
        Box { top() }
        Box { scene() }
        Box { below() }
    }) { (back, words, drawing, rest), constraints ->
        val width = constraints.maxWidth
        val loose = Constraints(minWidth = width, maxWidth = width)
        val belowPart = rest.measure(loose)
        val topPart = words.measure(loose)
        val free = screen.roundToPx() - belowPart.height
        val sceneHeight = (free - topPart.height).coerceIn(SceneMin.roundToPx(), SceneMax.roundToPx())
        val stageHeight = maxOf(topPart.height + sceneHeight, free)
        val backPart = back.measure(Constraints.fixed(width, stageHeight))
        val scenePart = drawing.measure(Constraints.fixed(width, sceneHeight))
        layout(width, stageHeight + belowPart.height) {
            backPart.place(0, 0)
            topPart.place(0, 0)
            scenePart.place(0, stageHeight - sceneHeight)
            belowPart.place(0, stageHeight)
        }
    }
}

/** "Você está na fila", the place in line as large as it fits, who is ahead and for how long. */
@Composable
private fun Place(shift: Shift) {
    val position = shift.queuePosition
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp), modifier = Modifier.padding(top = 4.dp)) {
            Box(Modifier.size(10.dp).background(Green, CircleShape))
            Text(if (position == 1) "Você é o próximo" else "Você está na fila", fontSize = 16.sp, fontWeight = FontWeight.Medium,
                modifier = Modifier.semantics { heading() })
        }
        if (position != null) BoxWithConstraints(Modifier.fillMaxWidth()) {
            // Two digits, a narrow phone or large text: the number gives room to the words beside it.
            val tall = position < 10 && maxWidth >= 310.dp && LocalDensity.current.fontScale <= 1.2f
            val digits = if (tall) 124.dp else 92.dp
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("${position}º", fontSize = with(LocalDensity.current) { digits.toSp() },
                    lineHeight = with(LocalDensity.current) { (digits * 1.04f).toSp() }, fontWeight = FontWeight.ExtraBold,
                    letterSpacing = (-0.05).em, maxLines = 1, softWrap = false)
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(aheadText(position), fontSize = 21.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold)
                    WaitingSince(shift.availableSince)
                }
            }
        } else WaitingSince(shift.availableSince)
    }
}

internal fun aheadText(position: Int): String = when (position) {
    1 -> "A próxima rota é sua"
    2 -> "1 motoboy na sua frente"
    else -> "${position - 1} motoboys na sua frente"
}

@Composable
private fun WaitingSince(availableSince: String?) {
    val now by produceState(Instant.now(), availableSince) { while (true) { delay(20_000); value = Instant.now() } }
    waitingText(availableSince, now)?.let {
        Text(it, fontSize = 15.sp, lineHeight = 20.sp, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f))
    }
}

/** One line for the four things the alerts depend on: all well, or the first one missing with its button. */
@Composable
private fun PhoneLine(actions: WorkActions) {
    val off = actions.alertOff
    if (off == null) Group {
        Line("Pode guardar o celular", "Ele toca quando sua rota sair.", leading = { IconTile(R.drawable.line_bell, TileTone.Good) },
            onClick = actions.openAlerts) { Forward() }
    } else Group(color = SoftAmber) {
        Line("O celular pode não tocar", off.missing, leading = { IconTile(R.drawable.line_warning, TileTone.Attention) }) {
            MiniButton("Resolver", name = "Resolver: ${off.title}", onClick = off.fix)
        }
    }
}

/** The day so far in three values; the whole strip opens Ganhos. With large text they become three lines. */
@Composable
private fun TodayStrip(today: Today, onHistory: () -> Unit) {
    val values = listOf("${today.deliveries}" to (if (today.deliveries == 1) "entrega hoje" else "entregas hoje"),
        reais(today.deliveryFeesCents) to "em entregas", reais(today.shiftFeeCents) to "de encosta")
    val open = Modifier.clickable(role = Role.Button, onClickLabel = "Ver ganhos", onClick = onHistory)
    Group {
        if (LocalDensity.current.fontScale > 1.15f) Column(open.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            values.forEach { (value, label) ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(label, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                    Text(value, fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false, style = tabular())
                }
            }
        } else Row(open.fillMaxWidth().height(IntrinsicSize.Min)) {
            values.forEachIndexed { index, (value, label) ->
                if (index > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(MaterialTheme.colorScheme.outlineVariant))
                Column(Modifier.weight(1f).padding(start = 14.dp, top = 14.dp, bottom = 16.dp)) {
                    Text(value, fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.01).em,
                        maxLines = 1, softWrap = false, style = tabular())
                    Text(label, fontSize = 14.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
