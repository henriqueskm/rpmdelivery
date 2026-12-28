package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.Explanation
import com.rpmdelivery.courier.ui.components.FoldingLine
import com.rpmdelivery.courier.ui.components.Forward
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.GroupDivider
import com.rpmdelivery.courier.ui.components.GroupLabel
import com.rpmdelivery.courier.ui.components.IconTile
import com.rpmdelivery.courier.ui.components.Line
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.Secondary
import com.rpmdelivery.courier.ui.components.TileTone
import com.rpmdelivery.courier.work.RELEASE_NOTES

private val helpTopics = listOf(
    "A loja não aparece em Início" to "Ela aparece depois que a loja aprovar seu vínculo no painel. Em Estabelecimentos você vê se ainda está aguardando.",
    "Pedi turno e nada aconteceu" to "A loja precisa aprovar o turno no painel. Você recebe um aviso quando ela aprovar.",
    "Não recebo os avisos" to "Abra Avisos e permissões e ative o que estiver desligado. Sem restrição de bateria, o aviso chega com a tela apagada.",
    "O cliente não vê a moto no mapa" to "O mapa usa sua localização só durante a rota. Permita a localização em Avisos e permissões.",
    "Como falo com a loja?" to "Durante o turno, toque no balão no canto de cima. A conversa é apagada quando a loja fecha o dia. Durante uma rota, você também pode ligar para a loja pela lista de entregas.",
    "Como recebo meus ganhos?" to "Os valores seguem as taxas da loja: encosta uma vez por dia e cada entrega concluída. O pagamento é combinado com a loja.",
)

/** "Ajuda": the walkthrough and the news, then the questions, one answer open at a time. */
@Composable
internal fun HelpContent(onBack: () -> Unit, onTutorial: () -> Unit, onReport: () -> Unit) {
    var notes by rememberSaveable { mutableStateOf(false) }
    var answer by rememberSaveable { mutableIntStateOf(-1) }
    Page("Ajuda", onBack) {
        Group {
            // The first-access walkthrough, again: each screen of the day with its picture.
            Line("Passo a passo do app", "As telas do dia, uma por uma", leading = { IconTile(R.drawable.line_play, TileTone.Good) },
                onClick = onTutorial) { Forward() }
            GroupDivider()
            FoldingLine("Novidades", "Versão ${RELEASE_NOTES.version}", notes, { IconTile(R.drawable.line_new) }, onToggle = { notes = !notes }) {
                Column(Modifier.padding(start = 72.dp, end = 16.dp, bottom = 14.dp)) { NotesList() }
            }
        }
        GroupLabel("Dúvidas")
        Group {
            helpTopics.forEachIndexed { index, (question, text) ->
                if (index > 0) GroupDivider()
                FoldingLine(question, null, open = answer == index, onToggle = { answer = if (answer == index) -1 else index }) {
                    Explanation(text, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp))
                }
            }
        }
        Secondary("Falar com a RPM", false, R.drawable.line_report, onReport)
    }
}

/** What changed in this version, title and one line each. */
@Composable
private fun NotesList() {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        RELEASE_NOTES.items.forEach { (title, detail) ->
            Column(Modifier.semantics(mergeDescendants = true) { }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Shown once after an update. The same notes stay in Ajuda. */
@Composable
fun NotesDialog(onClose: () -> Unit) {
    AlertDialog(onDismissRequest = onClose,
        title = { Text("Novidades da versão ${RELEASE_NOTES.version}") },
        text = { Column(Modifier.verticalScroll(rememberScrollState())) { NotesList() } },
        confirmButton = { TextButton(onClick = onClose, modifier = Modifier.heightIn(min = 48.dp)) { Text("Entendi") } })
}
