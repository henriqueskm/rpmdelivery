package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import com.rpmdelivery.courier.work.WorkController
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import com.rpmdelivery.courier.R
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.platform.LocalContext
import com.rpmdelivery.courier.ui.theme.ThemeMode
import com.rpmdelivery.courier.ui.theme.ThemePreference
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.ui.components.BrandMark
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.SoftGreen
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.TutorialSeen

/** The privacy policy page on the site, the same one given to Google's app registration. */
const val PRIVACY_URL = "https://rpmdelivery.vercel.app/privacidade"

/**
 * The signed-in courier's app: the fixed top line (☰ and today's earnings), the part chosen in the
 * side menu, and the menu itself.
 */
@Composable
fun WorkShell(work: WorkController, registration: CourierRegistration, busy: Boolean, onSignOut: () -> Unit) {
    val state by work.state.collectAsState()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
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
        CourierDrawer(drawer, registration, state.home?.shift, state.section,
            pendingStores = state.home?.stores?.count { !it.active } ?: 0, busy = busy,
            onSelect = { section -> scope.launch { drawer.close() }; todayOpen = false; work.show(section) },
            onSignOut = { scope.launch { drawer.close() }; onSignOut() })
    }) {
        // The conversation with the store takes the whole screen; back returns to the work.
        if (state.chatOpen) ChatScreen(work)
        else Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
            WorkHeader(work, onMenu = { todayOpen = false; scope.launch { drawer.open() } },
                todayOpen = todayOpen, onToday = { todayOpen = !todayOpen },
                onConversations = { todayOpen = false; work.openConversations() })
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                // The courier's day scrolls on its own terms: the queue scrolls, the route stays put.
                WorkScreen(work, registration, onTutorial = { tutorial = true })
                // Over the work, under the top line: the pill stays reachable to close it again.
                TodaySheet(work, todayOpen, onClose = { todayOpen = false })
            }
        }
    }
}

/**
 * Sun or moon at the top of the menu, a switch like the phone's own. The app starts in the phone's
 * mode; a tap goes to the other one. Going back to the phone's own mode follows the phone again.
 */
@Composable
private fun ThemeToggle(dark: Boolean, onToggle: () -> Unit) {
    val knob by animateDpAsState(if (dark) 0.dp else 30.dp, label = "theme-knob")
    val shape = RoundedCornerShape(100.dp)
    Box(Modifier.size(width = 64.dp, height = 48.dp)
        .toggleable(value = dark, role = Role.Switch, onValueChange = { onToggle() })
        .semantics { contentDescription = "Modo escuro" },
        contentAlignment = Alignment.Center) {
        Box(Modifier.size(width = 64.dp, height = 34.dp).clip(shape)
            .background(if (dark) Color(0xFF050806) else Color(0xFF7D8680))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)) {
            Icon(painterResource(if (dark) R.drawable.dark_mode else R.drawable.light_mode), contentDescription = null,
                tint = Color.White,
                modifier = Modifier.align(if (dark) Alignment.CenterEnd else Alignment.CenterStart).padding(horizontal = 9.dp).size(18.dp))
            Box(Modifier.align(Alignment.CenterStart).offset { IntOffset((4.dp + knob).roundToPx(), 0) }.size(26.dp).background(Color.White, CircleShape))
        }
    }
}

/**
 * The side menu: who is signed in, the parts of the app and "Sair". Opened by the ☰ on the top line only:
 * swiping from the edge would fight the swipe-to-confirm on the route.
 */
@Composable
fun CourierDrawer(
    drawer: DrawerState,
    registration: CourierRegistration,
    shift: Shift?,
    current: Section,
    pendingStores: Int,
    busy: Boolean,
    onSelect: (Section) -> Unit,
    onSignOut: () -> Unit,
) {
    var confirmSignOut by remember { mutableStateOf(false) }
    // With the drawer state the sheet also takes the back gesture while open.
    // The app's own surface, not Material's tinted default.
    ModalDrawerSheet(drawerState = drawer, modifier = Modifier.widthIn(max = 320.dp),
        drawerContainerColor = MaterialTheme.colorScheme.surface) {
        DrawerItems(registration, shift, current, pendingStores, onSelect, onSignOut = { if (!busy) confirmSignOut = true })
    }
    if (confirmSignOut) AlertDialog(onDismissRequest = { confirmSignOut = false },
        title = { Text("Sair da conta?") },
        text = {
            Text(if (shift != null) "Seu turno em ${shift.restaurantName} continua aberto na loja, mas este celular para de receber avisos. Se terminou o dia, encerre o turno antes."
                else "Para voltar, entre de novo com seu e-mail e senha.")
        },
        confirmButton = {
            TextButton(onClick = { confirmSignOut = false; onSignOut() }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Sair") }
        },
        dismissButton = {
            TextButton(onClick = { confirmSignOut = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Cancelar") }
        })
}

/** Each part of the menu with its symbol, so the courier finds it at a glance. */
private fun Section.icon(): Int = when (this) {
    Section.Home -> R.drawable.home
    Section.Stores -> R.drawable.store
    Section.Earnings -> R.drawable.wallet
    Section.Profile -> R.drawable.person
    Section.Alerts -> R.drawable.notifications
    Section.Help -> R.drawable.help
    Section.Feedback -> R.drawable.feedback
}

/** The menu's content: who is signed in, the parts of the app and "Sair". Also drawn small in the tutorial. */
@Composable
internal fun DrawerItems(
    registration: CourierRegistration,
    shift: Shift?,
    current: Section,
    pendingStores: Int,
    onSelect: (Section) -> Unit,
    onSignOut: () -> Unit,
) {
    val context = LocalContext.current
    val theme = ThemePreference.mode(context).collectAsState().value ?: ThemeMode.System
    val systemDark = isSystemInDarkTheme()
    val dark = when (theme) { ThemeMode.System -> systemDark; ThemeMode.Light -> false; ThemeMode.Dark -> true }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 12.dp)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                BrandMark()
                ThemeToggle(dark, onToggle = {
                    val next = !dark
                    ThemePreference.set(context, if (next == systemDark) ThemeMode.System else if (next) ThemeMode.Dark else ThemeMode.Light)
                })
            }
            Text(registration.name.ifBlank { "Motoboy" }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.semantics { heading() })
            listOf(registration.model, registration.plate).filter { it.isNotBlank() }.takeIf { it.isNotEmpty() }?.let {
                Text(it.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            shift?.let {
                Surface(color = SoftGreen, contentColor = Green, shape = RoundedCornerShape(100.dp)) {
                    Text("Em turno · ${it.restaurantName}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                }
            }
        }
        HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)
        Section.entries.forEach { section ->
            NavigationDrawerItem(
                label = { Text(section.label) },
                icon = { Icon(painterResource(section.icon()), contentDescription = null, modifier = Modifier.size(22.dp)) },
                selected = section == current,
                onClick = { onSelect(section) },
                // A count in a pill, read out whole: "Estabelecimentos" keeps one line beside its icon.
                badge = if (section == Section.Stores && pendingStores > 0) ({
                    Text("$pendingStores", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = Color.White,
                        modifier = Modifier.clearAndSetSemantics { contentDescription = "$pendingStores aguardando" }
                            .background(CoralFill, RoundedCornerShape(100.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
                }) else null,
                colors = NavigationDrawerItemDefaults.colors(selectedContainerColor = SoftGreen, selectedTextColor = Green,
                    selectedIconColor = Green),
                modifier = Modifier.padding(horizontal = 12.dp).heightIn(min = 56.dp),
            )
        }
        HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)
        NavigationDrawerItem(label = { Text("Sair") }, selected = false, onClick = onSignOut,
            icon = { Icon(painterResource(R.drawable.logout), contentDescription = null, modifier = Modifier.size(22.dp)) },
            modifier = Modifier.padding(horizontal = 12.dp).heightIn(min = 56.dp))
        Spacer(Modifier.heightIn(min = 16.dp))
        val uriHandler = LocalUriHandler.current
        TextButton(onClick = { uriHandler.openUri(PRIVACY_URL) }, modifier = Modifier.padding(horizontal = 16.dp).heightIn(min = 48.dp)) {
            Text("Política de privacidade")
        }
        Text("Versão ${BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 28.dp, vertical = 8.dp))
    }
}
