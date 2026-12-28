package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.ui.components.AskSheet
import com.rpmdelivery.courier.ui.theme.Stage
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.TutorialSeen
import com.rpmdelivery.courier.work.WorkController
import com.rpmdelivery.courier.work.WorkState
import kotlinx.coroutines.launch

/**
 * The signed-in courier's app: the fixed top line (☰ and today's earnings), the part chosen in the
 * side menu, and the menu itself.
 */
@Composable
fun WorkShell(work: WorkController, registration: CourierRegistration, busy: Boolean, onSignOut: () -> Unit) {
    val state by work.state.collectAsState()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    // What makes the phone ring: the waiting screen says what is missing, the menu counts it.
    val alerts = rememberAlertChecks()
    // The day's summary under the earnings pill.
    var todayOpen by rememberSaveable { mutableStateOf(false) }
    // The walkthrough: by itself the first time on a new install, then from Ajuda.
    val context = LocalContext.current
    var tutorial by rememberSaveable { mutableStateOf(TutorialSeen.due(context)) }
    val closeTutorial = { TutorialSeen.markSeen(context); tutorial = false }
    // "Rota pronta para retirada" opened the app: nothing stays over the route.
    LaunchedEffect(state.routeCalls) {
        if (state.routeCalls == 0) return@LaunchedEffect
        todayOpen = false
        if (tutorial) closeTutorial()
        drawer.snapTo(DrawerValue.Closed)
    }
    if (tutorial) TutorialScreen(registration, onDone = closeTutorial)
    // Only the ☰ opens it; once open, a swipe or a tap outside closes it.
    else ModalNavigationDrawer(drawerState = drawer, gesturesEnabled = drawer.isOpen, drawerContent = {
        CourierDrawer(drawer, registration, state, alertsOff = alerts.off().size, busy = busy,
            onClose = { scope.launch { drawer.close() } },
            onSelect = { section -> scope.launch { drawer.close() }; todayOpen = false; work.show(section) },
            onSignOut = { scope.launch { drawer.close() }; onSignOut() })
    }) {
        // The conversation with the store takes the whole screen; back returns to the work.
        if (state.chatOpen) ChatScreen(work)
        else Box(Modifier.fillMaxSize()) {
            // In line, the color of the street goes up behind the status bar too.
            if (state.inLine) Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.safeDrawing).background(Stage.sky))
            Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                // The parts of the menu bring their own top line, with the way back.
                if (state.section == Section.Home) WorkHeader(work, onMenu = { todayOpen = false; scope.launch { drawer.open() } },
                    todayOpen = todayOpen, onToday = { todayOpen = !todayOpen },
                    onConversations = { todayOpen = false; work.openConversations() })
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                    // The courier's day scrolls on its own terms: the queue scrolls, the route stays put.
                    WorkScreen(work, registration, alerts, onTutorial = { tutorial = true })
                    // Over the work, under the top line: the pill stays reachable to close it again.
                    TodaySheet(work, todayOpen, onClose = { todayOpen = false })
                }
            }
        }
    }
}

/**
 * The side menu: who is signed in, the parts of the app, the appearance and "Sair". Opened by the ☰ on the
 * top line only: swiping from the edge would fight the swipe-to-confirm on the route.
 */
@Composable
private fun CourierDrawer(
    drawer: DrawerState,
    registration: CourierRegistration,
    state: WorkState,
    alertsOff: Int,
    busy: Boolean,
    onClose: () -> Unit,
    onSelect: (Section) -> Unit,
    onSignOut: () -> Unit,
) {
    var confirmSignOut by remember { mutableStateOf(false) }
    val shift = state.home?.shift
    // With the drawer state the sheet also takes the back gesture while open.
    // The app's own surface, not Material's tinted default.
    ModalDrawerSheet(drawerState = drawer, modifier = Modifier.widthIn(max = 330.dp),
        drawerContainerColor = MaterialTheme.colorScheme.surface, drawerShape = RoundedCornerShape(topEnd = 22.dp, bottomEnd = 22.dp)) {
        DrawerItems(registration, shift, state.section, pendingStores = state.home?.stores?.count { !it.active } ?: 0,
            alertsOff = alertsOff, photo = state.photo, onSelect = onSelect, onClose = onClose, onSignOut = { if (!busy) confirmSignOut = true })
    }
    if (confirmSignOut) AskSheet("Sair da conta?",
        if (shift != null) "Seu turno em ${shift.restaurantName} continua aberto na loja, mas este celular para de receber avisos. Se terminou o dia, encerre o turno antes."
        else "Para voltar, entre de novo com seu e-mail e senha.",
        yes = "Sair da conta", onYes = { confirmSignOut = false; onSignOut() }, no = "Ficar no app", onNo = { confirmSignOut = false })
}
