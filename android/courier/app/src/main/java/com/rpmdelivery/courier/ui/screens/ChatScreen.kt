package com.rpmdelivery.courier.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.CustomerChatSummary
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.shift.ShiftNotifications
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.ui.theme.Ink
import com.rpmdelivery.courier.ui.theme.SoftCoral
import com.rpmdelivery.courier.ui.theme.SoftGreen
import com.rpmdelivery.courier.work.COURIER_QUICK_REPLIES
import com.rpmdelivery.courier.work.CUSTOMER_QUICK_REPLIES
import com.rpmdelivery.courier.work.Motion
import kotlinx.coroutines.delay
import com.rpmdelivery.courier.work.ChatLine
import com.rpmdelivery.courier.work.MAX_CHAT_LENGTH
import com.rpmdelivery.courier.work.Tick
import com.rpmdelivery.courier.work.WorkController
import com.rpmdelivery.courier.work.chatLines
import com.rpmdelivery.courier.ui.theme.filledButton

/**
 * The conversations on the top line. Off the street, the store's; on the street, also the route's
 * customers ([customers]). The badge counts what the store and the customers sent unseen.
 */
@Composable
fun ChatButton(unread: Int, onOpen: () -> Unit, customers: Boolean = false) {
    val name = if (customers) "Conversas com a loja e os clientes" else "Conversar com a loja"
    val label = when (unread) {
        0 -> name
        1 -> "$name, 1 mensagem nova"
        else -> "$name, $unread mensagens novas"
    }
    IconButton(onClick = onOpen, modifier = Modifier.size(48.dp).semantics { contentDescription = label }) {
        BadgedBox(badge = {
            if (unread > 0) Badge(containerColor = GreenFill, contentColor = Color.White) { Text(if (unread > 9) "9+" else "$unread") }
        }) {
            Icon(painterResource(R.drawable.chat_bubble), contentDescription = null, tint = MaterialTheme.colorScheme.onSurface)
        }
    }
}

/**
 * The conversation with the store of the shift, or with the customer of a stop on the street, in full
 * screen. The store deletes them at "Fechar o dia". A message shows at once with the clock while there
 * is no internet, one ✓ once the server has it and ✓✓ once the other side saw it. With the customer,
 * a moving motorcycle gets only the quick replies: typing waits until the courier stops.
 */
@Composable
fun ChatScreen(work: WorkController) {
    val state by work.state.collectAsState()
    val context = LocalContext.current
    // The screen keeps reading (and the conversation with it) while the chat covers the work.
    DisposableEffect(work) {
        work.setShown(true)
        onDispose { work.setShown(false) }
    }
    BackHandler(onBack = work::backFromChat)
    val view = state.chat
    val customerId = state.customerChatId
    val customer = customerId != null
    // On the street: "Loja" and "Clientes" tabs; inside one customer, "‹ Voltar" goes back to the list.
    val tabs = state.hasCustomers && !customer
    val listing = tabs && state.customerList
    val lines = remember(view, state.outbox) { chatLines(view, state.outbox) }
    // On screen, a new message needs no notification.
    LaunchedEffect(view?.messages?.size, customer, listing) {
        if (customer) ShiftNotifications.cancelCustomerChat(context) else if (!listing) ShiftNotifications.cancelChat(context)
    }
    // Riding or stopped, from the route's GPS: read again every 2 s.
    var moving by remember { mutableStateOf(Motion.moving()) }
    LaunchedEffect(customer) { while (customer) { moving = Motion.moving(); delay(2_000) } }
    val stopName = customerId?.let { id -> state.home?.route?.stops?.find { it.deliveryId == id }?.customerName }
    val list = rememberLazyListState()
    LaunchedEffect(lines.size) { if (lines.isNotEmpty()) list.animateScrollToItem(lines.size - 1) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding().imePadding(),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 480.dp).fillMaxSize()) {
            // The title in the middle of the screen; the back button keeps its corner and the title never runs under it.
            Box(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 8.dp), contentAlignment = Alignment.Center) {
                TextButton(onClick = work::backFromChat, modifier = Modifier.align(Alignment.CenterStart).heightIn(min = 48.dp)) {
                    Text("‹ Voltar", fontSize = 16.sp)
                }
                val storeName = state.home?.shift?.restaurantName
                Column(Modifier.padding(horizontal = 100.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(when {
                            customer -> view?.storeName?.ifBlank { null } ?: stopName ?: "Cliente"
                            tabs -> "Conversas"
                            else -> view?.storeName?.ifBlank { null } ?: storeName ?: "Loja"
                        },
                        style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1,
                        overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        modifier = Modifier.semantics { heading() })
                    Text(when {
                            customer -> "Conversa com o cliente"
                            tabs -> storeName ?: "Loja e clientes da rota"
                            else -> "Conversa do turno"
                        }, style = MaterialTheme.typography.bodySmall, maxLines = 1,
                        overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (tabs) ChatTabs(customers = listing, storeUnread = state.storeUnread, customerUnread = state.customerUnread,
                onStore = work::openChat, onCustomers = work::openCustomers)
            else HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            if (state.offline) Notice("Sem internet. As mensagens ficam com o relógio e saem sozinhas quando voltar.", SoftCoral)

            if (listing) {
                CustomerList(state.home?.customerChats.orEmpty(), state.home?.route, Modifier.weight(1f).fillMaxWidth(),
                    onOpen = work::openCustomerChat)
                return@Column
            }

            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    view == null && state.chatFailed -> Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Não deu para abrir a conversa. Confira a internet.", textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                        TextButton(onClick = { if (customerId != null) work.openCustomerChat(customerId) else work.openChat() },
                            modifier = Modifier.heightIn(min = 48.dp)) { Text("Tentar de novo") }
                    }
                    view == null && lines.isEmpty() -> Text("Abrindo a conversa…", Modifier.align(Alignment.Center),
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                    lines.isEmpty() -> Text(if (customer) "Nenhuma mensagem ainda. Avise o cliente por aqui." else "Nenhuma mensagem ainda. Fale com a loja por aqui.",
                        Modifier.align(Alignment.Center).padding(20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    else -> LazyColumn(Modifier.fillMaxSize(), state = list,
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(lines, key = { it.key }) { line ->
                            Bubble(line, customer, onRetry = { work.retryChat(line.key) }, onDiscard = { work.discardChat(line.key) })
                        }
                    }
                }
            }

            if (view != null && !view.open) {
                Notice(if (customer) "Entrega encerrada. A conversa fica para leitura." else "Turno encerrado. A conversa fica para leitura até a loja fechar o dia.", SoftGreen)
            } else if (customer) {
                if (moving) Notice("Em movimento: só as respostas rápidas. Pare a moto para escrever.", SoftCoral)
                Compose(enabled = state.home?.shift != null, onSend = work::sendChat, replies = CUSTOMER_QUICK_REPLIES,
                    typing = !moving, placeholder = "Mensagem para o cliente")
            } else {
                Compose(enabled = state.home?.shift != null, onSend = work::sendChat)
            }
        }
    }
}

@Composable
private fun Notice(text: String, color: Color) {
    Text(text, style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.fillMaxWidth().background(color).padding(horizontal = 16.dp, vertical = 10.dp)
            .semantics { liveRegion = LiveRegionMode.Polite })
}

private fun unreadLabel(name: String, unread: Int) = when (unread) {
    0 -> name
    1 -> "$name, 1 mensagem nova"
    else -> "$name, $unread mensagens novas"
}

@Composable
private fun UnreadBadge(unread: Int) {
    if (unread > 0) Badge(containerColor = GreenFill, contentColor = Color.White) { Text(if (unread > 9) "9+" else "$unread") }
}

/** On the street: "Loja" (the shift's conversation) and "Clientes" (the route's customers), each with what waits. */
@Composable
private fun ChatTabs(customers: Boolean, storeUnread: Int, customerUnread: Int, onStore: () -> Unit, onCustomers: () -> Unit) {
    PrimaryTabRow(selectedTabIndex = if (customers) 1 else 0, containerColor = MaterialTheme.colorScheme.background) {
        listOf(Triple("Loja", storeUnread, onStore), Triple("Clientes", customerUnread, onCustomers)).forEachIndexed { index, (name, unread, open) ->
            Tab(selected = (index == 1) == customers, onClick = open,
                selectedContentColor = MaterialTheme.colorScheme.primary,
                unselectedContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = unreadLabel(name, unread) }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.padding(vertical = 12.dp)) {
                    Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    UnreadBadge(unread)
                }
            }
        }
    }
}

/**
 * "Clientes": the route's customers in the route's order, the next stop marked. What a customer sent
 * unseen shows under the name with the badge; a delivery that ended stays readable until "Fechar o dia".
 */
@Composable
private fun CustomerList(chats: List<CustomerChatSummary>, route: CourierRoute?, modifier: Modifier, onOpen: (String) -> Unit) {
    val stops = route?.stops.orEmpty()
    val ordered = chats.sortedBy { chat -> stops.indexOfFirst { it.deliveryId == chat.deliveryId }.let { if (it < 0) Int.MAX_VALUE else it } }
    LazyColumn(modifier, contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 4.dp)) {
        items(ordered, key = { it.deliveryId }) { chat ->
            val stop = stops.find { it.deliveryId == chat.deliveryId }
            val name = stop?.customerName ?: "Cliente"
            val next = route?.nextDeliveryId == chat.deliveryId
            val detail = when {
                chat.unread > 0 && chat.lastBody != null -> chat.lastBody
                !chat.open -> "Entrega encerrada. Só leitura."
                else -> stop?.address ?: ""
            }
            val tag = when { next -> ", próxima parada"; !chat.open -> ", entrega encerrada"; else -> "" }
            Row(Modifier.fillMaxWidth().heightIn(min = 64.dp)
                .clickable { onOpen(chat.deliveryId) }
                .clearAndSetSemantics { contentDescription = unreadLabel("${stop?.sequence?.let { "${it}ª entrega, " }.orEmpty()}$name$tag", chat.unread) +
                    (if (chat.unread > 0 && chat.lastBody != null) ": ${chat.lastBody}" else "") }
                .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stop?.sequence?.let { "${it}º" } ?: "", style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.widthIn(min = 28.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1,
                            modifier = Modifier.weight(1f, fill = false))
                        if (next) Text("Próxima", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Ink,
                            modifier = Modifier.background(SoftGreen, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
                    }
                    Text(detail, style = MaterialTheme.typography.bodyMedium, maxLines = 1,
                        overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        fontWeight = if (chat.unread > 0) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (chat.unread > 0) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
                }
                UnreadBadge(chat.unread)
            }
            HorizontalDivider(Modifier.padding(start = 56.dp), color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

@Composable
private fun Bubble(line: ChatLine, customer: Boolean, onRetry: () -> Unit, onDiscard: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (line.mine) Alignment.End else Alignment.Start) {
        val shape = if (line.mine) RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp) else RoundedCornerShape(16.dp, 16.dp, 16.dp, 4.dp)
        val who = if (line.mine) "Você" else if (customer) "Cliente" else "Loja"
        val status = line.tick?.label(customer)?.let { ", $it" }.orEmpty()
        Column(Modifier.widthIn(max = 320.dp)
            .background(if (line.mine) SoftGreen else MaterialTheme.colorScheme.surfaceVariant, shape)
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .clearAndSetSemantics { contentDescription = "$who: ${line.body}${line.time?.let { ", $it" }.orEmpty()}$status" }) {
            Text(line.body, style = MaterialTheme.typography.bodyLarge, color = Ink)
            Row(Modifier.align(Alignment.End).padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                line.time?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                line.tick?.let { TickMark(it) }
            }
        }
        line.failed?.let { reason ->
            Text(reason, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite })
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = onRetry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tentar de novo") }
                TextButton(onClick = onDiscard, modifier = Modifier.heightIn(min = 48.dp)) { Text("Descartar") }
            }
        }
    }
}

@Composable
private fun TickMark(tick: Tick) {
    when (tick) {
        Tick.Pending -> Icon(painterResource(R.drawable.schedule), contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
        Tick.Sent -> Icon(painterResource(R.drawable.check), contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(15.dp))
        Tick.Read -> Icon(painterResource(R.drawable.done_all), contentDescription = null, tint = Green, modifier = Modifier.size(19.dp))
        Tick.Failed -> Icon(painterResource(R.drawable.priority), contentDescription = null,
            tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(14.dp))
    }
}

/**
 * Quick replies (one tap sends) and the text box. Big targets: it is used with gloves on, at a red light.
 * Without [typing] (riding, with a customer) only the quick replies show.
 */
@Composable
private fun Compose(enabled: Boolean, onSend: (String) -> Unit, replies: List<String> = COURIER_QUICK_REPLIES,
    typing: Boolean = true, placeholder: String = "Mensagem para a loja") {
    var text by rememberSaveable { mutableStateOf("") }
    val send = { if (text.isNotBlank()) { onSend(text); text = "" } }
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).padding(bottom = 8.dp)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            replies.forEach { reply ->
                OutlinedButton(onClick = { onSend(reply) }, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) { Text(reply) }
            }
        }
        if (typing) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = text, onValueChange = { text = it.take(MAX_CHAT_LENGTH) }, enabled = enabled,
                placeholder = { Text(placeholder) }, maxLines = 4,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { send() }),
                modifier = Modifier.weight(1f).semantics { contentDescription = "Mensagem" })
            Button(onClick = send, enabled = enabled && text.isNotBlank(), colors = filledButton(), modifier = Modifier.heightIn(min = 56.dp)) { Text("Enviar") }
        }
    }
}
