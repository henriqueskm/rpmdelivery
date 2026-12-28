package com.rpmdelivery.courier.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.theme.Amber
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.SoftAmber
import com.rpmdelivery.courier.ui.theme.SoftGreen

/** Lines that belong together, on one raised surface without a border. */
@Composable
internal fun Group(modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.surface, content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = RoundedCornerShape(20.dp), color = color, contentColor = MaterialTheme.colorScheme.onSurface, shadowElevation = 1.dp,
        modifier = modifier.fillMaxWidth()) { Column(content = content) }
}

@Composable
internal fun GroupDivider() = HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

/** The name over a group, when the page has more than one. */
@Composable
internal fun GroupLabel(text: String) = Text(text, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.onSurfaceVariant,
    modifier = Modifier.padding(start = 4.dp, top = 12.dp).semantics { heading() })

internal enum class TileTone { Neutral, Good, Attention }

/** The square before a line: its symbol, green when all is well and amber when something is missing. */
@Composable
internal fun IconTile(icon: Int, tone: TileTone = TileTone.Neutral) {
    val background = when (tone) { TileTone.Neutral -> MaterialTheme.colorScheme.surfaceVariant; TileTone.Good -> SoftGreen; TileTone.Attention -> SoftAmber }
    val content = when (tone) { TileTone.Neutral -> MaterialTheme.colorScheme.onSurface; TileTone.Good -> Green; TileTone.Attention -> Amber }
    Box(Modifier.size(42.dp).background(background, RoundedCornerShape(13.dp)), contentAlignment = Alignment.Center) {
        Icon(painterResource(icon), contentDescription = null, tint = content, modifier = Modifier.size(22.dp))
    }
}

/** A store's initials in the same square. A drawing: the name is beside it. */
@Composable
internal fun InitialsTile(initials: String) {
    Box(Modifier.size(42.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(13.dp)), contentAlignment = Alignment.Center) {
        Text(initials, fontSize = with(LocalDensity.current) { 15.dp.toSp() }, fontWeight = FontWeight.Bold)
    }
}

/**
 * One line of a [Group]: what it is, a few words about it, and at the end what can be done. With
 * [onClick] the whole line is the button. With very large text the end goes under the words.
 */
@Composable
internal fun Line(title: String, detail: String?, modifier: Modifier = Modifier, leading: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null) {
    val under = trailing != null && onClick == null && LocalDensity.current.fontScale > 1.25f
    Row(modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
        .heightIn(min = 68.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        leading?.invoke()
        Column(Modifier.weight(1f)) {
            // Read as one: the words alone, or the whole line when it is the button.
            Column(if (onClick == null) Modifier.semantics(mergeDescendants = true) { } else Modifier, verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
                detail?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            if (under) Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) { trailing?.invoke() }
        }
        if (!under && trailing != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { trailing() }
    }
}

/** A line that opens what is under it, with the arrow that turns over. */
@Composable
internal fun FoldingLine(title: String, detail: String?, open: Boolean, leading: (@Composable () -> Unit)? = null,
    value: String? = null, onToggle: () -> Unit, content: @Composable () -> Unit) {
    Column {
        Line(title, detail, Modifier.semantics { stateDescription = if (open) "Aberto" else "Fechado" }, leading, onToggle) {
            value?.let { Text(it, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, style = tabular()) }
            Chevron(open)
        }
        if (open) content()
    }
}

/** The small arrow of what opens downward; turned over while open. */
@Composable
internal fun Chevron(open: Boolean) {
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Icon(painterResource(R.drawable.line_open), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(22.dp).rotate(turn))
}

/** The small arrow of a line that goes to another screen. */
@Composable
internal fun Forward() = Icon(painterResource(R.drawable.line_forward), contentDescription = null,
    tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp))

/** A short state beside a name: "Aguardando", "Recusado". */
@Composable
internal fun Chip(text: String) = Text(text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant,
    maxLines = 1, modifier = Modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(100.dp)).padding(horizontal = 10.dp, vertical = 4.dp))

/** The explanation a "?" opened. */
@Composable
internal fun Explanation(text: String, modifier: Modifier = Modifier) = Text(text, fontSize = 15.sp, lineHeight = 21.sp,
    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = modifier)
