package com.rpmdelivery.courier.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.ui.theme.SoftGreen
import com.rpmdelivery.courier.work.ItemsCheck
import com.rpmdelivery.courier.work.OrderItem

/**
 * "Confira com o cliente": the order's items, big, right after the courier reaches the door (swipe or
 * GPS), so a forgotten drink is noticed there and not after he left. "Conferi com o cliente" closes it
 * and the swipe to deliver is next. "Faltou item" turns the list into checkboxes and "Avisar a loja"
 * sends the store what is missing in the conversation; the delivery goes on as usual.
 */
@Composable
fun OrderItemsDialog(check: ItemsCheck, onChecked: () -> Unit, onMissing: (List<OrderItem>) -> Unit,
                     onDismiss: () -> Unit = onChecked) {
    // A tap outside never closes it by accident; back does, without counting as checked: the swipe to
    // deliver opens it again.
    Dialog(onDismissRequest = onDismiss,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        var choosing by rememberSaveable(check.deliveryId) { mutableStateOf(false) }
        var missing by rememberSaveable(check.deliveryId) { mutableStateOf(listOf<Int>()) }
        // It "pops" in with a buzz: the courier's eyes are on the customer, not on the phone.
        val haptics = LocalHapticFeedback.current
        val pop = remember(check.deliveryId) { Animatable(0.82f) }
        LaunchedEffect(check.deliveryId) {
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            pop.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = 420f))
        }
        val units = check.items.sumOf { it.quantity }
        Box(Modifier.fillMaxSize().systemBarsPadding().padding(12.dp), contentAlignment = Alignment.Center) {
            Surface(shape = RoundedCornerShape(22.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 6.dp,
                modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth().testTag("order-items")
                    .graphicsLayer { scaleX = pop.value; scaleY = pop.value; alpha = ((pop.value - 0.82f) / 0.18f).coerceIn(0f, 1f) }) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(if (choosing) "O que faltou?" else "Confira com o cliente", style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
                    Text(listOfNotNull(check.reference?.takeIf { it.isNotBlank() }?.let { "#$it" }, check.customerName,
                        if (units == 1) "1 item" else "$units itens").joinToString(" · "),
                        style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                        check.items.forEachIndexed { index, item ->
                            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            ItemRow(item, choosing = choosing, checked = index in missing,
                                onToggle = { missing = if (index in missing) missing - index else missing + index })
                        }
                    }
                    if (choosing) {
                        Button(onClick = { onMissing(missing.sorted().map { check.items[it] }) }, enabled = missing.isNotEmpty(),
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                                contentColor = MaterialTheme.colorScheme.onError),
                            shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
                            Text(if (missing.isEmpty()) "Toque no que faltou" else "Avisar a loja", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        }
                        TextButton(onClick = { choosing = false; missing = emptyList() },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Voltar") }
                    } else {
                        Button(onClick = onChecked, shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = GreenFill, contentColor = Color.White),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 60.dp)) {
                            Text("Conferi com o cliente", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                        }
                        OutlinedButton(onClick = { choosing = true }, shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                            Text("Faltou item", fontSize = 16.sp)
                        }
                    }
                }
            }
        }
    }
}

/** "2x" in a green badge, the name big, the options and the customer's note under it. */
@Composable
private fun ItemRow(item: OrderItem, choosing: Boolean, checked: Boolean, onToggle: () -> Unit) {
    val toggle = if (choosing) Modifier.toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle() }) else Modifier
    Row(Modifier.fillMaxWidth().then(toggle).heightIn(min = 56.dp).padding(vertical = 10.dp),
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (choosing) Checkbox(checked = checked, onCheckedChange = null)
        Box(Modifier.background(SoftGreen, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 4.dp)) {
            Text("${item.quantity}x", color = Green, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(item.name, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, lineHeight = 24.sp)
            item.details.forEach { detail ->
                Text(detail, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
