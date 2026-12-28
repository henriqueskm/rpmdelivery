package com.rpmdelivery.courier.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.ui.theme.Scrim
import com.rpmdelivery.courier.ui.theme.filledButton
import com.rpmdelivery.courier.work.CourierHome
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.Stop
import com.rpmdelivery.courier.work.StopPayment
import com.rpmdelivery.courier.work.Store
import com.rpmdelivery.courier.work.StoreContact
import com.rpmdelivery.courier.work.Today
import com.rpmdelivery.courier.work.WorkState
import java.time.OffsetDateTime
import java.time.ZoneOffset
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** One page of the walkthrough: a picture of the screen, then what to do there. */
internal class TutorialPage(val title: String, val text: String, val screen: @Composable () -> Unit)

/**
 * "Passo a passo": the first time a new courier reaches Início (and again from Ajuda), each moment of the
 * day as a page, with the real screen drawn small and sample data in it. "Próximo" or a swipe goes on,
 * "Pular" leaves at any page; back goes to the page before.
 */
@Composable
fun TutorialScreen(registration: CourierRegistration, onDone: () -> Unit) {
    val pages = remember(registration) { tutorialPages(registration) }
    val pager = rememberPagerState { pages.size }
    val scope = rememberCoroutineScope()
    val motion = rememberMotion()
    val page = pager.currentPage
    val last = page == pages.lastIndex
    fun go(to: Int) {
        scope.launch { if (motion) pager.animateScrollToPage(to) else pager.scrollToPage(to) }
    }
    BackHandler { if (page > 0) go(page - 1) else onDone() }
    // A Surface, not a plain background: the text takes the theme's color (in dark mode too).
    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
      Box(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 480.dp).fillMaxSize()) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 24.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Passo ${page + 1} de ${pages.size}", style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                if (!last) TextButton(onClick = onDone, modifier = Modifier.heightIn(min = 48.dp)) { Text("Pular") }
            }
            HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth(), key = { it }) { index -> PageContent(pages[index]) }
            Dots(pages.size, page)
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (page > 0) OutlinedButton(onClick = { go(page - 1) }, shape = RoundedCornerShape(16.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                    modifier = Modifier.weight(1f).heightIn(min = 56.dp)) {
                    Text("Voltar", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                }
                Button(onClick = { if (last) onDone() else go(page + 1) }, shape = RoundedCornerShape(16.dp), colors = filledButton(),
                    modifier = Modifier.weight(1f).heightIn(min = 56.dp)) {
                    Text(if (last) "Começar" else "Próximo", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
      }
    }
}

/** The picture takes what the text leaves; the text keeps at most half the page and scrolls with very large fonts. */
@Composable
private fun PageContent(page: TutorialPage) {
    BoxWithConstraints(Modifier.fillMaxSize().padding(horizontal = 24.dp)) {
        val textMax = maxHeight * 0.5f
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp, bottom = 20.dp), contentAlignment = Alignment.Center) {
                page.screen()
            }
            Column(Modifier.fillMaxWidth().heightIn(max = textMax).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(page.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { heading() })
                Text(page.text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Where the courier is in the walkthrough, at a glance. "Passo 2 de 8" at the top says it in words. */
@Composable
private fun Dots(count: Int, current: Int) {
    Row(Modifier.fillMaxWidth().padding(top = 12.dp).clearAndSetSemantics { }, horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically) {
        repeat(count) { index ->
            val on = index == current
            Box(Modifier.padding(horizontal = 3.dp).size(width = if (on) 20.dp else 8.dp, height = 8.dp)
                .background(if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, CircleShape))
        }
    }
}

/** The size the app's screens are drawn at before being shrunk: a common phone (tall enough for a whole stop). */
private val ScreenWidth = 360.dp
private val ScreenHeight = 720.dp

/**
 * A real screen of the app drawn small inside a phone outline, as large as the space allows. It is a picture:
 * taps never reach the buttons inside (a swipe still turns the page), and a screen reader hears [description].
 * The phone's font size is left out inside it, so the picture always shows the whole screen.
 */
@Composable
private fun PhoneMiniature(description: String, content: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val scale = minOf(maxWidth / ScreenWidth, maxHeight / ScreenHeight, 1f)
        val shape = RoundedCornerShape(20.dp)
        Box(Modifier.size(ScreenWidth * scale, ScreenHeight * scale)
            .clearAndSetSemantics { contentDescription = description }
            .clip(shape)
            .background(MaterialTheme.colorScheme.background)
            .border(1.dp, MaterialTheme.colorScheme.outline, shape)) {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, 1f)) {
                Box(Modifier.layout { measurable, constraints ->
                    val width = ScreenWidth.roundToPx()
                    val height = ScreenHeight.roundToPx()
                    val placeable = measurable.measure(Constraints.fixed(width, height))
                    layout(constraints.constrainWidth((width * scale).roundToInt()), constraints.constrainHeight((height * scale).roundToInt())) {
                        placeable.placeWithLayer(0, 0) {
                            scaleX = scale; scaleY = scale; transformOrigin = TransformOrigin(0f, 0f)
                        }
                    }
                }) { content() }
            }
            // On top of the drawing: it takes the taps without consuming them, so the pager still sees a swipe.
            Box(Modifier.matchParentSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } })
        }
    }
}

/** Início as the courier sees it: the top line and the moment's content, from [state]. */
@Composable
private fun SampleScreen(state: WorkState) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        WorkTopLine(state, onMenu = {}, todayOpen = false, onToday = {}, onConversations = {})
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            HomeContent(state, state.home?.route, SampleActions)
        }
    }
}

/** The welcome page: the brand, large. */
@Composable
private fun Welcome() {
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically)) {
        Surface(color = Color(0xFFFB673B), shape = RoundedCornerShape(28.dp), modifier = Modifier.size(112.dp)) {
            Image(painterResource(R.drawable.brand_bolt), contentDescription = null, modifier = Modifier.fillMaxSize())
        }
        Text("RpmDelivery", fontSize = 28.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Text("Motoboy", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** The side menu open over Início, as after a tap on ☰. */
@Composable
private fun MenuScreen(state: WorkState, registration: CourierRegistration) {
    Box(Modifier.fillMaxSize()) {
        SampleScreen(state)
        Box(Modifier.matchParentSize().background(Scrim))
        Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(topEnd = 22.dp, bottomEnd = 22.dp),
            modifier = Modifier.width(316.dp).fillMaxHeight()) {
            DrawerItems(registration, state.home?.shift, Section.Home, pendingStores = 0, alertsOff = 0, photo = null,
                onSelect = {}, onClose = {}, onSignOut = {})
        }
    }
}

/** The pages, in the order of the courier's day. Names and addresses in the pictures are made up. */
internal fun tutorialPages(registration: CourierRegistration): List<TutorialPage> {
    val first = registration.name.trim().substringBefore(' ')
    val sampleRegistration = registration.copy(name = registration.name.ifBlank { "Motoboy" })
    return listOf(
        TutorialPage(
            if (first.isEmpty()) "Boas-vindas ao RpmDelivery" else "Boas-vindas, $first!",
            "Seu cadastro está pronto. Em poucos passos, veja como funciona o seu dia no app: entrar na equipe da loja, " +
                "pegar turno, fazer as entregas e acompanhar seus ganhos.",
        ) { Welcome() },
        TutorialPage(
            "Entre na equipe da loja",
            "Peça o convite para a loja. Toque em \"Ler QR Code do convite\" e aponte a câmera para o QR Code, ou digite o " +
                "código. Depois toque em \"Pedir vínculo\". Quando a loja aprovar, ela aparece em Início.",
        ) { PhoneMiniature("Exemplo da tela Início sem loja, com o botão Ler QR Code do convite") { SampleScreen(Samples.noStore) } },
        TutorialPage(
            "Peça seu turno",
            "Quando for trabalhar, toque em \"Pedir turno\". A loja aprova pelo painel e o celular avisa.",
        ) { PhoneMiniature("Exemplo da tela Início com a loja aprovada e o botão Pedir turno") { SampleScreen(Samples.stores) } },
        TutorialPage(
            "Chegue na loja e entre na fila",
            "Com o turno aprovado, vá para a loja. Com a localização ligada, você entra na fila sozinho ao chegar. " +
                "Deixe as notificações ligadas e a bateria sem restrição: o celular toca quando chegar a sua vez, mesmo com a tela apagada.",
        ) { PhoneMiniature("Exemplo da fila: você é o segundo, com 1 motoboy na sua frente, na porta da loja") { SampleScreen(Samples.queue) } },
        TutorialPage(
            "Pegue os pedidos e inicie a rota",
            "Quando a loja liberar a retirada, o app abre sozinho na rota. Pegue os pedidos, veja o que levar (maquininha e troco) " +
                "e deslize para iniciar a rota.",
        ) { PhoneMiniature("Exemplo da rota liberada, com o que levar e o botão de deslizar para iniciar a rota") { SampleScreen(Samples.released) } },
        TutorialPage(
            "Uma entrega de cada vez",
            "Um cliente por vez, com o prazo e quanto cobrar. \"Navegar\" abre o mapa. Na porta, deslize ao chegar, confira " +
                "os itens e deslize para confirmar a entrega. No iFood, digite o código que o cliente falar. " +
                "Não deu certo? Toque em \"Não consegui entregar\".",
        ) { PhoneMiniature("Exemplo de uma entrega na rota: cliente, endereço, prazo, pagamento e o botão de deslizar ao chegar") { SampleScreen(Samples.onRoute) } },
        TutorialPage(
            "Volte para a loja",
            "Terminou as entregas? Volte para a loja. Com a localização ligada, a chegada é registrada sozinha e você volta para a fila. " +
                "Pedido que não foi entregue volta com você.",
        ) { PhoneMiniature("Exemplo da volta para a loja, com o botão Navegar até a loja") { SampleScreen(Samples.returning) } },
        TutorialPage(
            "Menu, ganhos e conversa",
            "O ☰ no canto de cima abre o menu: Ganhos, Estabelecimentos, Meu cadastro, Avisos e permissões, Ajuda e Relatar erro ou sugestão. " +
                "No turno, o valor no alto mostra quanto você tem a receber hoje, e o balão abre a conversa com a loja. " +
                "Este passo a passo fica em Ajuda.",
        ) { PhoneMiniature("Exemplo do menu aberto, com Início, Ganhos, Estabelecimentos, Meu cadastro, Avisos e permissões, Ajuda e Relatar erro ou sugestão") { MenuScreen(Samples.queue, sampleRegistration) } },
    )
}

/** Buttons drawn in the pictures: none of them does anything. */
private val SampleActions = WorkActions(
    requestShift = {}, endShift = {}, startRoute = {}, complete = { _, _ -> }, fail = { _, _, _, _ -> },
    arrive = {}, retry = {}, navigate = {}, dial = {},
)

/** Made-up stores, customers and values for the pictures. Never sent anywhere. */
private object Samples {
    private val store = Store("tutorial-store", "Cozinha da Vila", "ACTIVE", address = "Rua da Loja, 10")
    private val contact = StoreContact("Cozinha da Vila", "+551130000000", "Rua da Loja, 10", null, null)
    private val today = Today(deliveries = 3, shiftFeeCents = 2000, deliveryFeesCents = 2100, totalCents = 4100)
    private fun shift(position: Int?) = Shift("tutorial-shift", store.restaurantId, store.name, "AVAILABLE", position,
        OffsetDateTime.now(ZoneOffset.UTC).minusMinutes(18).withNano(0).toString())
    /** A deadline 25 minutes from when the picture is drawn: the countdown shows in green. */
    private fun soon(): String = OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(25).withNano(0).toString()

    private fun stop(id: String, sequence: Int, status: String, name: String, address: String, payment: StopPayment?) =
        Stop(id, sequence, status, false, name, address, "Casa 2", "Vila Nova", "${1040 + sequence}", null, null, null,
            soon(), 0, payment, arrivalKnown = true)

    private fun route(status: String, stops: List<Stop>, released: Boolean = true) = CourierRoute(
        "tutorial-route", status, 1, stops.firstOrNull { it.status == "NEXT" }?.deliveryId, released, contact, stops)

    val noStore: WorkState get() = WorkState(home = CourierHome(emptyList(), null, null), loading = false)
    val stores: WorkState get() = WorkState(home = CourierHome(listOf(store), null, null), loading = false)
    val queue: WorkState get() = WorkState(home = CourierHome(listOf(store), shift(2), null, today), loading = false)
    val released: WorkState get() = WorkState(loading = false, home = CourierHome(listOf(store), shift(null), route("PREPARING", listOf(
        stop("tutorial-1", 1, "ASSIGNED", "Helena Prado", "Rua das Acácias, 55", StopPayment("CASH", 4590, 5000)),
        stop("tutorial-2", 2, "ASSIGNED", "Igor Nunes", "Avenida Brasil, 900", StopPayment("PAID", null, null)),
    )), today))
    val onRoute: WorkState get() = WorkState(loading = false, home = CourierHome(listOf(store), shift(null), route("ON_ROUTE", listOf(
        stop("tutorial-1", 1, "NEXT", "Helena Prado", "Rua das Acácias, 55", StopPayment("CASH", 4590, 5000)),
        stop("tutorial-2", 2, "ON_ROUTE", "Igor Nunes", "Avenida Brasil, 900", StopPayment("PAID", null, null)),
    )), today))
    val returning: WorkState get() = WorkState(loading = false, home = CourierHome(listOf(store), shift(null), route("RETURNING", listOf(
        stop("tutorial-1", 1, "DELIVERED", "Helena Prado", "Rua das Acácias, 55", StopPayment("CASH", 4590, 5000)),
        stop("tutorial-2", 2, "DELIVERED", "Igor Nunes", "Avenida Brasil, 900", StopPayment("PAID", null, null)),
    )), today.copy(deliveries = 5, deliveryFeesCents = 3500, totalCents = 5500)))
}
