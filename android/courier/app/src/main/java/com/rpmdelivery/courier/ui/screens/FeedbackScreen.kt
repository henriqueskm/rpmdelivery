package com.rpmdelivery.courier.ui.screens

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.Primary
import com.rpmdelivery.courier.ui.components.Secondary
import com.rpmdelivery.courier.ui.components.Segment
import com.rpmdelivery.courier.ui.components.Segments
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.work.FeedbackKind
import com.rpmdelivery.courier.work.FeedbackStatus
import com.rpmdelivery.courier.work.MAX_FEEDBACK_LENGTH

/** What helps to find an error: the app's version, Android's and the phone model. Nothing about the person. */
internal fun deviceContext(): String =
    "App ${BuildConfig.VERSION_NAME} · Android ${Build.VERSION.RELEASE} · ${Build.MANUFACTURER} ${Build.MODEL}".take(200)

/** From here on the count of letters shows, before the limit cuts the message. */
private const val COUNT_FROM = MAX_FEEDBACK_LENGTH - 200

/** "Relatar erro ou sugestão": a message to the RPM. For the store there is the conversation. */
@Composable
internal fun FeedbackContent(status: FeedbackStatus, onSend: (FeedbackKind, String) -> Unit, onAnother: () -> Unit, onBack: () -> Unit) {
    var kind by rememberSaveable { mutableStateOf(FeedbackKind.ERROR) }
    var text by rememberSaveable { mutableStateOf("") }
    Page("Relatar erro ou sugestão", onBack, help = if (status.sent) null else
        "Vai para a RPM, que faz o aplicativo, junto com a versão do app e o modelo do celular. Para falar da entrega, use a conversa com a loja.") {
        if (status.sent) Sent { text = ""; onAnother() }
        else {
            Segments(FeedbackKind.entries.map { Segment(it.label, if (it == FeedbackKind.ERROR) R.drawable.line_bug else R.drawable.line_idea) },
                kind.ordinal, enabled = !status.sending) { kind = FeedbackKind.entries[it] }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedTextField(value = text, onValueChange = { text = it.take(MAX_FEEDBACK_LENGTH) }, enabled = !status.sending,
                    placeholder = { Text(kind.hint) }, minLines = 6, shape = RoundedCornerShape(20.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        unfocusedContainerColor = MaterialTheme.colorScheme.surface, focusedContainerColor = MaterialTheme.colorScheme.surface,
                        disabledContainerColor = MaterialTheme.colorScheme.surface, unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Sua mensagem" })
                if (text.length > COUNT_FROM) Text("${text.length} de $MAX_FEEDBACK_LENGTH", fontSize = 13.sp, textAlign = TextAlign.End,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxWidth().padding(end = 6.dp))
            }
            status.error?.let {
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
            Primary(if (status.sending) "Enviando…" else "Enviar para a RPM", status.sending || text.trim().length < 3) { onSend(kind, text) }
        }
    }
}

@Composable
private fun ColumnScope.Sent(onAnother: () -> Unit) {
    Spacer(Modifier.weight(1f))
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(88.dp).background(GreenFill, CircleShape), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.line_check), contentDescription = null, tint = Color.White, modifier = Modifier.size(42.dp))
        }
        Text("Mensagem enviada", fontSize = 26.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite })
        Text("A RPM recebeu e vai olhar. Se precisar, a gente chama no seu WhatsApp.", fontSize = 16.sp, lineHeight = 23.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Spacer(Modifier.size(4.dp))
        Secondary("Enviar outra", false, onClick = onAnother)
    }
    Spacer(Modifier.weight(1.4f))
}
