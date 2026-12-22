package com.rpmdelivery.courier.ui.screens

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.work.FeedbackKind
import com.rpmdelivery.courier.work.FeedbackStatus
import com.rpmdelivery.courier.work.MAX_FEEDBACK_LENGTH

/** What helps to find an error: the app's version, Android's and the phone model. Nothing about the person. */
internal fun deviceContext(): String =
    "App ${BuildConfig.VERSION_NAME} · Android ${Build.VERSION.RELEASE} · ${Build.MANUFACTURER} ${Build.MODEL}".take(200)

/** "Relatar erro ou sugestão": a message to the RPM. For the store there is the conversation. */
@Composable
internal fun FeedbackContent(status: FeedbackStatus, onSend: (FeedbackKind, String) -> Unit, onAnother: () -> Unit, onBack: () -> Unit) {
    var kind by rememberSaveable { mutableStateOf(FeedbackKind.ERROR) }
    var text by rememberSaveable { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Card {
            if (status.sent) {
                Heading("Mensagem enviada")
                Text("Obrigado! A RPM recebeu e vai olhar. Se precisar de mais detalhes, a gente chama no seu WhatsApp.",
                    style = MaterialTheme.typography.bodyLarge, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                Secondary("Enviar outra", false) { text = ""; onAnother() }
            } else {
                Heading("Relatar erro ou sugestão", "Vai para a RPM, que faz o aplicativo. Para falar da entrega, use a conversa com a loja.")
                Row(Modifier.fillMaxWidth().selectableGroup()) {
                    FeedbackKind.entries.forEach { option ->
                        Row(Modifier.weight(1f).heightIn(min = 48.dp)
                            .selectable(selected = kind == option, enabled = !status.sending, onClick = { kind = option }, role = Role.RadioButton),
                            verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected = kind == option, onClick = null)
                            Spacer(Modifier.width(8.dp))
                            Text(option.label, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
                Text(kind.hint, style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(value = text, onValueChange = { text = it.take(MAX_FEEDBACK_LENGTH) }, enabled = !status.sending,
                    label = { Text("Sua mensagem") }, minLines = 4,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth())
                status.error?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
                Primary(if (status.sending) "Enviando…" else "Enviar para a RPM", status.sending || text.trim().length < 3) { onSend(kind, text) }
            }
        }
        Secondary("Voltar ao início", false, onBack)
    }
}
