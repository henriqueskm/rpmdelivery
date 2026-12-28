package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.AskSheet
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.GroupDivider
import com.rpmdelivery.courier.ui.components.IconTile
import com.rpmdelivery.courier.ui.components.InitialsTile
import com.rpmdelivery.courier.ui.components.Line
import com.rpmdelivery.courier.ui.components.MiniButton
import com.rpmdelivery.courier.ui.components.Opening
import com.rpmdelivery.courier.ui.components.Primary
import com.rpmdelivery.courier.ui.components.Quiet
import com.rpmdelivery.courier.ui.components.Secondary
import com.rpmdelivery.courier.ui.components.SwipeToConfirm
import com.rpmdelivery.courier.ui.components.TileTone
import com.rpmdelivery.courier.ui.components.UpdateNotice
import com.rpmdelivery.courier.ui.theme.Coral
import com.rpmdelivery.courier.ui.theme.SoftCoral
import com.rpmdelivery.courier.work.InviteCard
import com.rpmdelivery.courier.work.InviteLink
import com.rpmdelivery.courier.work.InvitePhase
import com.rpmdelivery.courier.work.LocationCopy
import com.rpmdelivery.courier.work.LocationProblem
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.Store

/** Off duty: each approved store with its "Pedir turno", or how to get into a first one. */
@Composable
internal fun StoresContent(stores: List<Store>, busy: Boolean, actions: WorkActions, inviting: Boolean = false) {
    val active = stores.filter { it.active }
    val waiting = stores.filterNot { it.active }
    if (active.isEmpty()) Opening("Nenhuma loja aprovada",
        if (inviting) null else "Peça o convite à loja e leia o QR Code aqui no aplicativo. Quando a loja aprovar, ela aparece aqui.")
    else Opening("Onde você vai rodar hoje?", "Peça o turno e vá para a loja. Você entra na fila ao chegar.")
    UpdateNotice(actions.update)
    if (active.isNotEmpty()) {
        Group {
            active.forEachIndexed { index, store ->
                if (index > 0) GroupDivider()
                Line(store.name, store.address?.takeIf { it.isNotBlank() }, leading = { InitialsTile(initials(store.name)) }) {
                    MiniButton("Pedir turno", enabled = !busy, name = "Pedir turno em ${store.name}") { actions.requestShift(store) }
                }
            }
        }
    }
    if (waiting.isNotEmpty()) Group {
        waiting.forEachIndexed { index, store ->
            if (index > 0) GroupDivider()
            Line(store.name, "Aguardando a loja aprovar seu vínculo.", leading = { IconTile(R.drawable.line_clock, TileTone.Attention) })
        }
    }
    when {
        inviting -> Unit
        active.isEmpty() -> {
            Primary("Ler QR Code do convite", busy, R.drawable.line_qr, actions.invite.scan)
            InviteCodeEntry(busy, actions.invite.enter)
        }
        // Already working for a store: another store's invite is a quiet link, not the main action.
        else -> Quiet("Ler convite de outra loja", busy, R.drawable.line_qr, onClick = actions.invite.scan)
    }
}

/** The code printed under the QR Code, for when the camera cannot read it. */
@Composable
internal fun InviteCodeEntry(busy: Boolean, onCode: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var wrong by remember { mutableStateOf(false) }
    if (!open) {
        Quiet("Digitar o código do convite", busy) { open = true }
        return
    }
    OutlinedTextField(value = text, onValueChange = { text = it.take(30); wrong = false }, label = { Text("Código do convite") },
        supportingText = { Text(if (wrong) "Digite os 20 caracteres do código, com ou sem hífens." else "20 caracteres, com ou sem hífens") },
        isError = wrong, singleLine = true, enabled = !busy, modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false, imeAction = ImeAction.Done))
    Secondary("Continuar com o código", busy) {
        val code = InviteLink.normalize(text)
        if (code == null) wrong = true else { onCode(code); text = ""; open = false }
    }
}

/** The invite just read: which store it is and the request for a link. */
@Composable
internal fun InviteContent(card: InviteCard, busy: Boolean, actions: InviteActions) {
    Card {
        val name = card.restaurantName
        when (card.phase) {
            InvitePhase.Waiting, InvitePhase.Checking -> {
                Heading("Convite recebido")
                Text("Conferindo o convite…", modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
            InvitePhase.Ready, InvitePhase.Sending -> {
                Heading(name ?: "Convite de uma loja", "Convite para trabalhar com esta loja")
                Text("Peça o vínculo. A loja confere seu cadastro e aprova pelo painel.",
                    style = MaterialTheme.typography.bodyLarge)
                card.message?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                Primary(if (card.phase == InvitePhase.Sending) "Enviando…" else "Pedir vínculo", busy || card.phase == InvitePhase.Sending, onClick = actions.request)
                Quiet("Agora não", busy, onClick = actions.dismiss)
            }
            InvitePhase.Failed -> {
                Heading(name ?: "Convite")
                card.message?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                if (card.retry) Secondary("Tentar novamente", busy, onClick = actions.retry)
                Quiet("Fechar", busy, onClick = actions.dismiss)
            }
        }
    }
}

/** The shift was asked for: what happens next, and the way to give up. */
@Composable
internal fun PendingShift(shift: Shift, busy: Boolean, actions: WorkActions) {
    Opening("Aguardando a loja aprovar", "Quando a loja aprovar, o celular avisa. Vá para a loja: você entra na fila ao chegar.")
    UpdateNotice(actions.update)
    Group { Line(shift.restaurantName, "Turno pedido", leading = { IconTile(R.drawable.line_clock, TileTone.Attention) }) }
    Secondary("Cancelar pedido de turno", busy) { actions.endShift(shift) }
}

/**
 * Approved from home: the line starts at the store. The GPS registers the arrival by itself (shift
 * service); the swipe covers a phone without location, as on the way back.
 */
@Composable
internal fun ComingToTheStore(shift: Shift, busy: Boolean, actions: WorkActions, store: Store?) {
    Opening("Turno aprovado", "Venha para a loja. Você entra na fila quando chegar.")
    UpdateNotice(actions.update)
    val address = store?.address?.takeIf { it.isNotBlank() }
    Group {
        Line(shift.restaurantName, address, leading = { InitialsTile(initials(shift.restaurantName)) })
        GroupDivider()
        if (actions.locationOn) Line("Chegada automática", "Com a localização ligada, a chegada é registrada sozinha.",
            leading = { IconTile(R.drawable.line_place, TileTone.Good) })
        else Line("Localização desligada", "Ligue a localização para entrar na fila sozinho ao chegar.",
            leading = { IconTile(R.drawable.line_place, TileTone.Attention) })
    }
    if (!actions.locationOn) Secondary(LocationCopy.action(actions.locationProblem ?: LocationProblem.NO_PERMISSION), busy, onClick = actions.askLocation)
    if (store != null && (address != null || store.latitude != null)) Secondary("Ver o caminho até a loja", busy, R.drawable.line_navigate) {
        actions.navigate(mapQuery(store.latitude, store.longitude, address.orEmpty()))
    }
    SwipeToConfirm("Deslize quando chegar na loja", busy, SoftCoral, Coral, Coral, busyLabel = "Registrando chegada…") { actions.arriveForShift() }
    EndShift(shift, busy, actions, stay = "Continuar no turno")
}

/**
 * Ending the shift happens once, at the end of the day: a quiet link at the foot of the screen,
 * confirmed in a sheet, so a stray tap never takes the courier out of line.
 */
@Composable
internal fun EndShift(shift: Shift, busy: Boolean, actions: WorkActions, stay: String = "Continuar na fila") {
    var confirming by remember { mutableStateOf(false) }
    Quiet("Encerrar turno", busy) { confirming = true }
    if (confirming) AskSheet("Encerrar o turno?", "Você sai da fila de ${shift.restaurantName}. Para voltar, peça um novo turno na loja.",
        yes = "Sim, encerrar", onYes = { confirming = false; actions.endShift(shift) }, no = stay, onNo = { confirming = false })
}
