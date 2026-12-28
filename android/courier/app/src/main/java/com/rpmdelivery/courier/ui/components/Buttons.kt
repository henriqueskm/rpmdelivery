package com.rpmdelivery.courier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.ui.theme.filledButton

/** The one action of a screen: orange, full width. */
@Composable
internal fun Primary(label: String, busy: Boolean, icon: Int? = null, onClick: () -> Unit) = WideButton(label, busy, icon, filledButton(), onClick)

/** What may be done, but is not the point of the screen: gray, full width. */
@Composable
internal fun Secondary(label: String, busy: Boolean, icon: Int? = null, onClick: () -> Unit) = WideButton(label, busy, icon,
    ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.surfaceVariant, contentColor = MaterialTheme.colorScheme.onSurface,
        disabledContainerColor = MaterialTheme.colorScheme.surfaceVariant, disabledContentColor = MaterialTheme.colorScheme.onSurfaceVariant), onClick)

@Composable
private fun WideButton(label: String, busy: Boolean, icon: Int?, colors: ButtonColors, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = !busy, shape = RoundedCornerShape(16.dp), colors = colors,
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
        icon?.let { Icon(painterResource(it), contentDescription = null, modifier = Modifier.padding(end = 10.dp).size(22.dp)) }
        Text(label, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, modifier = Modifier.padding(vertical = 4.dp))
    }
}

/** A way out that never competes with the rest: text only. [danger] for what cannot be undone. */
@Composable
internal fun Quiet(label: String, busy: Boolean = false, icon: Int? = null, danger: Boolean = false, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = !busy, shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.textButtonColors(
            contentColor = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant),
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        icon?.let { Icon(painterResource(it), contentDescription = null, modifier = Modifier.padding(end = 10.dp).size(20.dp)) }
        Text(label, fontSize = 16.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
    }
}

/** The action of one line of a list. [name] says which line it is for, to who cannot see it. */
@Composable
internal fun MiniButton(label: String, enabled: Boolean = true, name: String? = null, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(12.dp), colors = filledButton(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
        modifier = Modifier.heightIn(min = 48.dp).semantics { name?.let { contentDescription = it } }) {
        Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** A round button with its symbol only; [name] is what a screen reader says. */
@Composable
internal fun RoundButton(icon: Int, name: String, modifier: Modifier = Modifier, enabled: Boolean = true,
    container: Color = MaterialTheme.colorScheme.surfaceVariant, content: Color = MaterialTheme.colorScheme.onSurface,
    size: Dp = 48.dp, iconSize: Dp = 20.dp, onClick: () -> Unit) {
    Surface(onClick = onClick, enabled = enabled, shape = CircleShape, color = container, contentColor = content,
        modifier = modifier.size(size).semantics { contentDescription = name; role = Role.Button }) {
        Box(contentAlignment = Alignment.Center) { Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(iconSize)) }
    }
}

/** The discreet "?": opens and closes the explanation of [subject], which stays out of the way until asked for. */
@Composable
internal fun HelpDot(subject: String, open: Boolean, onToggle: (Boolean) -> Unit) {
    val ink = MaterialTheme.colorScheme.onSurface
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Box(Modifier.size(48.dp).clip(CircleShape).toggleable(value = open, role = Role.Switch, onValueChange = onToggle)
        .clearAndSetSemantics { contentDescription = "Sobre $subject" }, contentAlignment = Alignment.Center) {
        Box(Modifier.size(22.dp).background(if (open) ink else Color.Transparent, CircleShape)
            .border(1.5.dp, if (open) ink else muted, CircleShape), contentAlignment = Alignment.Center) {
            // A symbol, not a text to read: the same size whatever the phone's font size.
            Text("?", fontSize = with(LocalDensity.current) { 13.dp.toSp() }, lineHeight = with(LocalDensity.current) { 16.dp.toSp() },
                fontWeight = FontWeight.Bold, color = if (open) MaterialTheme.colorScheme.background else muted)
        }
    }
}

/** One choice of [Segments]. */
internal class Segment(val label: String, val icon: Int? = null, val name: String? = null)

/** Two or three choices side by side, one always on: the period of the earnings, the appearance, error or idea. */
@Composable
internal fun Segments(options: List<Segment>, selected: Int, enabled: Boolean = true, onSelect: (Int) -> Unit) {
    // With large text the symbols give their room to the words.
    val withIcons = LocalDensity.current.fontScale <= 1.2f
    Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(16.dp)).padding(4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        options.forEachIndexed { index, option ->
            val on = index == selected
            val color = if (on) MaterialTheme.colorScheme.background else MaterialTheme.colorScheme.onSurfaceVariant
            Row(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
                .background(if (on) MaterialTheme.colorScheme.onSurface else Color.Transparent)
                .selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = { onSelect(index) })
                .semantics { option.name?.let { contentDescription = it } },
                horizontalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                if (withIcons && option.icon != null) Icon(painterResource(option.icon), contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
                Text(option.label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = color, maxLines = 1)
            }
        }
    }
}
