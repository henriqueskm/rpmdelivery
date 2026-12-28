package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.Chip
import com.rpmdelivery.courier.ui.components.Explanation
import com.rpmdelivery.courier.ui.components.FoldingLine
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.GroupDivider
import com.rpmdelivery.courier.ui.components.InitialsTile
import com.rpmdelivery.courier.ui.components.Line
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.Primary
import com.rpmdelivery.courier.ui.components.RoundButton
import com.rpmdelivery.courier.work.Store
import com.rpmdelivery.courier.work.WorkState
import com.rpmdelivery.courier.work.historyDate

/** Every store link: approved ones work on Início; pending ones wait for the store. Another store's invite starts here too. */
@Composable
internal fun StoresDirectory(state: WorkState, actions: WorkActions, onBack: () -> Unit) {
    val stores = state.home?.stores.orEmpty().sortedBy { !it.active }
    val refused = state.home?.refusedStores.orEmpty()
    var refusedOpen by rememberSaveable { mutableStateOf(false) }
    Page("Estabelecimentos", onBack) {
        Feedback(state)
        when {
            state.home == null -> Text("Carregando suas lojas…")
            stores.isEmpty() -> Text("Nenhuma loja ainda. Leia o QR Code do convite que a loja mostra no painel.", fontSize = 16.sp,
                modifier = Modifier.padding(4.dp))
            else -> Group {
                stores.forEachIndexed { index, store ->
                    if (index > 0) GroupDivider()
                    StoreLine(store, actions)
                }
            }
        }
        if (refused.isNotEmpty()) Group {
            FoldingLine("Vínculos recusados", null, open = refusedOpen, value = "${refused.size}", onToggle = { refusedOpen = !refusedOpen }) {
                Column {
                    refused.forEach { store ->
                        GroupDivider()
                        val word = if (store.suspended) "Suspenso" else "Recusado"
                        Line(store.name, store.since?.let { "$word desde ${historyDate(it.take(10))}" } ?: word,
                            leading = { InitialsTile(initials(store.name)) })
                    }
                    Explanation("Se foi engano, fale com a loja e peça um novo convite.", Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp))
                }
            }
        }
        Column(Modifier.padding(top = 6.dp)) {
            Primary(if (stores.isEmpty()) "Ler QR Code do convite" else "Ler convite de outra loja", state.busy, R.drawable.line_qr, actions.invite.scan)
            InviteCodeEntry(state.busy, actions.invite.enter)
        }
    }
}

/** An approved store with a call and the way there; nothing shows for what the store never filled in. */
@Composable
private fun StoreLine(store: Store, actions: WorkActions) {
    val address = store.address?.takeIf { it.isNotBlank() }
    val canNavigate = address != null || (store.latitude != null && store.longitude != null)
    val phone = store.phone
    Line(store.name, if (store.active) address else "Aguardando a loja aprovar", leading = { InitialsTile(initials(store.name)) },
        trailing = when {
            !store.active -> ({ Chip("Aguardando") })
            phone == null && !canNavigate -> null
            else -> ({
                phone?.let { RoundButton(R.drawable.line_call, "Ligar para ${store.name}") { actions.dial(it) } }
                if (canNavigate) RoundButton(R.drawable.line_navigate, "Como chegar em ${store.name}") {
                    actions.navigate(mapQuery(store.latitude, store.longitude, address.orEmpty()))
                }
            })
        })
}
