package com.rpmdelivery.courier.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.GreenFill
import androidx.compose.ui.graphics.Color
import com.rpmdelivery.courier.work.CodePrompt

/**
 * "Código de entrega do iFood": a card in the middle of the screen over a dimmed route (the route
 * sheet already uses the swipe up, so never a bottom sheet). Four big boxes, the number keyboard
 * opens by itself and the card sits above it. Cancelar goes back without marking anything.
 * [CodePrompt.cleared] erases the digits after a wrong code; any other failure keeps them.
 */
@Composable
fun DeliveryCodeDialog(prompt: CodePrompt, onConfirm: (String) -> Unit, onCancel: () -> Unit) {
    // Back and a tap outside never discard the digits by accident: only Cancelar closes it.
    Dialog(onDismissRequest = onCancel,
        properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        var digits by remember(prompt.deliveryId, prompt.cleared) { mutableStateOf("") }
        val focus = remember { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        LaunchedEffect(prompt.deliveryId, prompt.cleared) { focus.requestFocus(); keyboard?.show() }
        val ready = digits.length == 4 && !prompt.sending
        Box(Modifier.fillMaxSize().systemBarsPadding().imePadding().padding(16.dp), contentAlignment = Alignment.Center) {
            Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 6.dp,
                modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth().testTag("delivery-code-card")) {
                // Only with very large text on a small phone does the card itself scroll.
                Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(if (prompt.storeCode) "Código de entrega" else "Código de entrega do iFood", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.semantics { heading() })
                    Text(if (prompt.storeCode) "Peça ao cliente os 4 últimos números do telefone dele."
                        else "Peça ao cliente os 4 números do app do iFood.", style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                    BasicTextField(
                        value = digits,
                        onValueChange = { typed -> if (!prompt.sending) digits = typed.filter(Char::isDigit).take(4) },
                        singleLine = true,
                        enabled = !prompt.sending,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { if (ready) onConfirm(digits) }),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus)
                            .semantics { contentDescription = "Código de 4 números" },
                        decorationBox = { _ -> CodeBoxes(digits) },
                    )
                    prompt.error?.let {
                        Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge,
                            fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = onCancel, enabled = !prompt.sending, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                            Text("Cancelar")
                        }
                        Button(onClick = { onConfirm(digits) }, enabled = ready,
                            colors = ButtonDefaults.buttonColors(containerColor = GreenFill, contentColor = Color.White),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                            Text(if (prompt.sending) "Conferindo…" else "Confirmar", fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
    }
}

/** Four big boxes, one digit each; the next empty one is outlined where the next digit goes. */
@Composable
private fun CodeBoxes(digits: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        repeat(4) { index ->
            val current = index == digits.length
            Box(
                Modifier.weight(1f).heightIn(min = 60.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp))
                    .border(if (current) 2.dp else 1.dp,
                        if (current) Green else MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Text(digits.getOrNull(index)?.toString().orEmpty(), fontSize = 30.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}
