package com.rpmdelivery.courier.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.spring
import androidx.compose.material3.LocalTextStyle
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.foundation.layout.height
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.ColumnScope
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BottomSheetScaffold
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetScaffoldState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.material3.IconButton
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.GpsPoint
import com.rpmdelivery.courier.work.NotesSeen
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.work.Today
import com.rpmdelivery.courier.work.reais
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.rpmdelivery.courier.shift.ShiftService
import com.rpmdelivery.courier.shift.RouteBubble
import com.rpmdelivery.courier.shift.CurrentPosition
import com.rpmdelivery.courier.work.WorkCopy
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.runtime.key
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.StationaryNotice
import com.rpmdelivery.courier.ui.components.SwipeToConfirm
import com.rpmdelivery.courier.ui.components.OrderItemsDialog
import com.rpmdelivery.courier.ui.components.DeliveryCodeDialog
import com.rpmdelivery.courier.ui.components.BigValue
import com.rpmdelivery.courier.ui.components.MiniButton
import com.rpmdelivery.courier.ui.components.Opening
import com.rpmdelivery.courier.ui.components.Secondary
import com.rpmdelivery.courier.ui.components.tabular
import com.rpmdelivery.courier.ui.theme.Amber
import com.rpmdelivery.courier.ui.theme.Stage
import com.rpmdelivery.courier.ui.theme.filledButton
import androidx.compose.foundation.layout.wrapContentWidth
import com.rpmdelivery.courier.ui.theme.Coral
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.ui.theme.PillColor
import com.rpmdelivery.courier.ui.theme.Scrim
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.SoftCoral
import com.rpmdelivery.courier.ui.theme.SoftGreen
import com.rpmdelivery.courier.ui.theme.SoftAmber
import com.rpmdelivery.courier.work.pendingText
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.FailureReason
import com.rpmdelivery.courier.work.Shift
import com.rpmdelivery.courier.work.Stop
import com.rpmdelivery.courier.work.Store
import com.rpmdelivery.courier.work.WorkController
import com.rpmdelivery.courier.work.WorkState
import com.rpmdelivery.courier.work.canGoNow
import com.rpmdelivery.courier.work.clockTime
import com.rpmdelivery.courier.work.shortAddress
import com.rpmdelivery.courier.work.Countdown
import com.rpmdelivery.courier.work.countdown
import com.rpmdelivery.courier.work.DeadlineTone
import androidx.compose.runtime.produceState
import java.time.Instant
import com.rpmdelivery.courier.work.InviteLink
import com.rpmdelivery.courier.ui.components.InviteScanner
import com.rpmdelivery.courier.work.stopLabel
import com.rpmdelivery.courier.work.RouteKit
import com.rpmdelivery.courier.work.RouteMaps
import com.rpmdelivery.courier.work.StopPayment
import com.rpmdelivery.courier.work.kitLines
import com.rpmdelivery.courier.work.paymentDetail
import com.rpmdelivery.courier.work.paymentTitle
import com.rpmdelivery.courier.work.routeKit
import com.rpmdelivery.courier.work.shiftEndedText
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.runtime.saveable.rememberSaveable
import android.app.Activity
import android.content.ContextWrapper
import androidx.core.app.ActivityCompat
import com.rpmdelivery.courier.shift.LocationCheck
import com.rpmdelivery.courier.ui.components.LocationAlert
import com.rpmdelivery.courier.ui.components.LocationOffCard
import com.rpmdelivery.courier.ui.components.rememberLocationProblem
import com.rpmdelivery.courier.ui.components.UpdatePrompt
import com.rpmdelivery.courier.ui.components.rememberUpdatePrompt
import com.rpmdelivery.courier.work.LOCATION_REMINDER_MS
import com.rpmdelivery.courier.work.LocationProblem

/** The signed-in courier's day: ask for a shift, wait in line, run the route, come back. */
@Composable
fun WorkScreen(work: WorkController, registration: CourierRegistration, alerts: List<AlertCheck>, onTutorial: () -> Unit) {
    val state by work.state.collectAsState()
    DisposableEffect(work) {
        work.setShown(true)
        onDispose { work.setShown(false) }
    }
    val context = LocalContext.current
    fun open(intent: Intent, missing: String) {
        try { context.startActivity(intent) } catch (_: ActivityNotFoundException) { work.inform(missing) }
    }

    // The shift service follows the open shift: alerts while waiting, GPS on the route.
    val shiftOpen = state.home?.shift != null
    LaunchedEffect(shiftOpen, state.home != null) {
        if (shiftOpen) ShiftService.start(context) else if (state.home != null) ShiftService.stop(context)
    }
    // On the street (route started or heading back) the bubble over the maps app may show.
    val onStreet = state.home?.route?.status.let { it == "ON_ROUTE" || it == "RETURNING" }
    LaunchedEffect(onStreet, state.home != null) { if (state.home != null) RouteBubble.setRoute(context, onStreet) }
    // On the street, each time the app is on screen: the moment Android lets the GPS start. With a weak
    // connection at the start, the service only learned of the route later, in the background, where
    // Android refuses the location; it stays refused until the app shows again (phone test 2026-12-03).
    val streetRoute = state.home?.route?.routeId?.takeIf { onStreet }
    LifecycleResumeEffect(streetRoute) {
        if (streetRoute != null) ShiftService.track(context, streetRoute)
        onPauseOrDispose { }
    }

    // Permissions are asked at the moment they make sense; a refusal never blocks the work.
    // The location as it is now: the app's permission and the phone's own switch, read again when either moves.
    val location = rememberLocationProblem()
    val locationProblem = location.value
    // "Não perguntar de novo": Android answers at once without showing anything, so the app's page opens instead.
    var permissionBlocked by remember { mutableStateOf(false) }
    var pendingStore by remember { mutableStateOf<Store?>(null) }
    val notificationsAsk = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        pendingStore?.let(work::requestShift); pendingStore = null
    }
    var pendingRoute by remember { mutableStateOf<CourierRoute?>(null) }
    val locationAsk = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        location.value = LocationCheck.problem(context)
        permissionBlocked = !hasLocation(context) && context.findActivity()?.let {
            !ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.ACCESS_FINE_LOCATION)
        } == true
        pendingRoute?.let(work::startRoute); pendingRoute = null
    }
    val askPermission = { locationAsk.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
    // One button for whatever is off: the phone's switch opens its page, the permission Android's own dialog.
    val askLocation = {
        when {
            locationProblem == LocationProblem.SWITCHED_OFF -> open(LocationCheck.switchIntent(), "Abra as configurações do celular e ligue a localização.")
            permissionBlocked -> open(LocationCheck.appSettingsIntent(context), "Abra as configurações do celular e permita a localização.")
            else -> askPermission()
        }
    }
    var scanning by remember { mutableStateOf(false) }

    val actions = WorkActions(
        requestShift = { store ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                pendingStore = store
                notificationsAsk.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else work.requestShift(store)
        },
        endShift = work::endShift,
        startRoute = { route ->
            if (hasLocation(context)) work.startRoute(route) else { pendingRoute = route; askPermission() }
        },
        askLocation = askLocation,
        locationOn = locationProblem == null,
        locationProblem = locationProblem,
        // Each swipe carries where the phone is: the server compares it with the address or the store.
        complete = { route, stop -> work.completeDelivery(route, stop, CurrentPosition.read(context)) },
        openCode = work::openDeliveryCode,
        arrived = work::markArrived,
        goNow = work::goNow,
        showItems = work::showItems,
        fail = work::reportFailure,
        // "Cheguei" asks the GPS now when there is no recent reading: without a position the server refuses it.
        arrive = { route -> work.arriveAtStore(route) { CurrentPosition.fresh(context) } },
        arriveForShift = { work.arriveForShift { CurrentPosition.fresh(context) } },
        retry = work::refresh,
        openHistory = work::openHistory,
        alertOff = alerts.off().firstOrNull(),
        update = rememberUpdatePrompt(inShift = shiftOpen, free = state.home != null && state.home?.route == null),
        openAlerts = { work.show(Section.Alerts) },
        navigate = { query -> open(Intent(Intent.ACTION_VIEW, query.toUri()), "Nenhum aplicativo de mapas encontrado neste aparelho.") },
        position = { CurrentPosition.read(context) },
        dial = { phone -> open(Intent(Intent.ACTION_DIAL, "tel:$phone".toUri()), "Nenhum aplicativo de telefone encontrado neste aparelho.") },
        invite = InviteActions(
            scan = { scanning = true },
            enter = work::receiveInvite,
            request = work::requestLink,
            dismiss = work::dismissInvite,
            retry = work::retryInvite,
        ),
        maps = work.maps,
    )
    if (scanning) InviteScanner(onInvite = { code -> scanning = false; work.receiveInvite(code) }, onClose = { scanning = false })
    // "Entregue" far from the address: confirm only if it really was delivered; the store sees the distance.
    state.farPrompt?.let { prompt ->
        AlertDialog(onDismissRequest = work::cancelFarDelivery,
            title = { Text("Você está longe do endereço") },
            text = {
                Text("O celular está a ${WorkCopy.distance(prompt.meters)} do endereço de ${prompt.customerName}. " +
                    "Confirme só se entregou mesmo: a loja vai ver a distância.")
            },
            confirmButton = {
                TextButton(onClick = work::confirmFarDelivery, modifier = Modifier.heightIn(min = 48.dp)) { Text("Confirmar entrega") }
            },
            dismissButton = {
                TextButton(onClick = work::cancelFarDelivery, modifier = Modifier.heightIn(min = 48.dp)) { Text("Cancelar") }
            })
    }
    // The delivery code (iFood's or the store's): a card in the middle of the screen, never a sheet (the route sheet uses the swipe up).
    state.codePrompt?.let { prompt ->
        DeliveryCodeDialog(prompt, onConfirm = { code -> work.submitDeliveryCode(code, CurrentPosition.read(context)) },
            onCancel = work::cancelDeliveryCode)
    }
    // At the door: the order's items, to check with the customer before handing it over.
    state.itemsCheck?.let { check -> OrderItemsDialog(check, onChecked = work::closeItems, onMissing = work::reportMissing, onDismiss = work::hideItems) }
    // On the street with the location off (phone test 2026-12-08: nothing said it): a card over the route. It comes
    // back each time the location goes off again, each time the app returns to the screen and every two minutes
    // while it stays off; turning the location on closes it by itself. The card on the route stays meanwhile.
    var locationLater by remember { mutableStateOf(false) }
    LaunchedEffect(locationProblem) { locationLater = false }
    LifecycleResumeEffect(Unit) { locationLater = false; onPauseOrDispose { } }
    LaunchedEffect(locationLater, locationProblem) {
        if (locationLater && locationProblem != null) { delay(LOCATION_REMINDER_MS); locationLater = false }
    }
    if (onStreet && locationProblem != null && !locationLater)
        LocationAlert(locationProblem, onFix = askLocation, onLater = { locationLater = true })
    // Right after an update: what is new in this version, once. A fresh install skips it.
    var notesDue by remember { mutableStateOf(NotesSeen.due(context, BuildConfig.VERSION_CODE)) }
    if (notesDue) NotesDialog(onClose = { NotesSeen.markSeen(context, BuildConfig.VERSION_CODE); notesDue = false })
    // Back from any part of the menu returns to Início.
    BackHandler(enabled = state.section != Section.Home) { work.show(Section.Home) }
    val route = state.home?.route
    val home = { work.show(Section.Home) }
    when (state.section) {
        Section.Earnings -> HistoryContent(state, onBack = home, onRetry = work::loadHistory)
        Section.Stores -> StoresDirectory(state, actions, onBack = home)
        Section.Profile -> ProfileContent(registration, state, onDelete = work::deleteAccount, onBack = home,
            onPhoto = work::savePhoto, onRemovePhoto = work::removePhoto)
        Section.Alerts -> AlertsContent(alerts, onBack = home)
        Section.Help -> HelpContent(onBack = home, onTutorial = onTutorial, onReport = { work.show(Section.Feedback) })
        Section.Feedback -> FeedbackContent(state.feedback, onSend = { kind, text -> work.sendFeedback(kind, text, deviceContext()) },
            onAnother = work::newFeedback, onBack = home)
        Section.Home -> HomeContent(state, route, actions)
    }
}

/** Início as the courier's moment asks: the stores, the line, or the route on the street. Also drawn small in the tutorial. */
@Composable
internal fun HomeContent(state: WorkState, route: CourierRoute?, actions: WorkActions) {
    val shift = state.home?.shift
    when {
        shift != null && state.inLine -> QueueContent(state, shift, actions)
        // On the street the screen stays put; the route's stops slide up from the bottom.
        route != null && (route.status == "ON_ROUTE" || route.status == "RETURNING") -> RouteSheetScreen(state, route, actions)
        else -> Scrolling { WorkContent(state, actions) }
    }
}

@Composable
private fun Scrolling(content: @Composable () -> Unit) {
    Column(Modifier.widthIn(max = 480.dp).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp)) { content() }
}

/**
 * What every courier screen says first: no connection, what just worked, what was refused.
 * [refusalBelow]: on a route the refusal shows under the swipe instead (see [Refusal]).
 */
@Composable
internal fun Feedback(state: WorkState, refusalBelow: Boolean = false) {
    if (state.offline) Banner("Sem conexão. Mostrando os últimos dados; o aplicativo tenta de novo sozinho.", SoftCoral)
    if (state.pendingDeliveries > 0) Banner(pendingText(state.pendingDeliveries), SoftAmber)
    state.notice?.let { Banner(it, SoftGreen, Green) }
    if (!refusalBelow) state.message?.let {
        Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    }
}

/**
 * Why a swipe did not go through ("você está a 2,3 km da loja"), right under the swipe. At the top of
 * the screen it went unseen and the thumb sliding back looked like a swipe that failed.
 */
@Composable
private fun Refusal(message: String?) {
    message ?: return
    Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.fillMaxWidth().background(SoftCoral, RoundedCornerShape(12.dp)).padding(12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite })
}

/**
 * The route on the street: the current stop and its actions fixed on screen, and a sheet at the
 * bottom with every stop of the route and the store's phone. The sheet opens to three quarters of
 * the screen at most, so the stop above stays in sight. Only with very large text, when the stop
 * cannot fit, does the top part scroll.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RouteSheetScreen(state: WorkState, route: CourierRoute, actions: WorkActions) {
    val sheet = rememberBottomSheetScaffoldState()
    val scope = rememberCoroutineScope()
    val open = sheet.bottomSheetState.targetValue == SheetValue.Expanded
    BackHandler(enabled = open) { scope.launch { sheet.bottomSheetState.partialExpand() } }
    BoxWithConstraints(Modifier.widthIn(max = 480.dp).fillMaxSize()) {
        val sheetMax = maxHeight * 0.75f
        BottomSheetScaffold(
            scaffoldState = sheet,
            // Closed it shows the handle and the title line only, never half a stop.
            sheetPeekHeight = 82.dp,
            sheetShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
            sheetContainerColor = MaterialTheme.colorScheme.surface,
            sheetShadowElevation = 10.dp,
            containerColor = MaterialTheme.colorScheme.background,
            sheetDragHandle = {
                Box(Modifier.padding(top = 10.dp, bottom = 4.dp).size(width = 36.dp, height = 4.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(2.dp)))
            },
            sheetContent = {
                Column(Modifier.fillMaxWidth().heightIn(max = sheetMax).padding(horizontal = 20.dp)) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
                        .clickable(onClickLabel = if (open) "Fechar a lista" else "Ver as entregas") {
                            scope.launch { if (open) sheet.bottomSheetState.partialExpand() else sheet.bottomSheetState.expand() }
                        }, verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Entregas da rota", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.semantics { heading() })
                            // The store let a failed stop be tried again: that shows with the list closed too, in
                            // place of the count (the card above has it), so the line never wraps.
                            if (route.retries > 0) Text(novasTentativas(route.retries), style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold, color = Coral)
                            else Text("${entregues(route.delivered)} de ${route.stops.size}", style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        // Its own target inside the row: a tap here opens Maps, not the list.
                        WholeRouteButton(route, actions)
                        Icon(painterResource(if (open) R.drawable.expand_more else R.drawable.expand_less), contentDescription = null,
                            // Narrower than the old "▾" (18 dp in all): "Entregas da rota" keeps one line at 360 dp with large text.
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(start = 6.dp).size(width = 12.dp, height = 8.dp))
                    }
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        // The picked stop is on the card above: the list gets out of its way.
                        StopRows(route, busy = state.busy) { stop ->
                            scope.launch { sheet.bottomSheetState.partialExpand() }
                            actions.goNow(route, stop)
                        }
                        route.store.phone?.let { phone ->
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            TextButton(onClick = { actions.dial(phone) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Ligar para a loja") }
                        }
                    }
                }
            },
        ) { inner ->
            Column(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Feedback(state, refusalBelow = true)
                RouteContent(route, state.home?.shift, state.busy, actions, withStops = false, refusal = state.message)
                StationaryNotice()
            }
        }
    }
}

/**
 * The courier's fixed top line: the menu, and today's earnings in the middle.
 * The earnings only show with an open shift: off duty there is nothing to follow.
 */
@Composable
fun WorkHeader(work: WorkController, onMenu: () -> Unit, todayOpen: Boolean = false, onToday: () -> Unit = work::openHistory,
    onConversations: () -> Unit = work::openConversations) {
    val state by work.state.collectAsState()
    WorkTopLine(state, onMenu, todayOpen, onToday, onConversations)
}

/** The top line as [state] says: also drawn small, with sample data, in the tutorial. */
@Composable
internal fun WorkTopLine(state: WorkState, onMenu: () -> Unit, todayOpen: Boolean, onToday: () -> Unit, onConversations: () -> Unit) {
    // In line, the street begins under it: the same color, up to the status bar (see WorkShell).
    val background = if (state.inLine) Stage.sky else MaterialTheme.colorScheme.background
    Row(Modifier.fillMaxWidth().background(background).wrapContentWidth().widthIn(max = 480.dp).fillMaxWidth()
        .padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onMenu, modifier = Modifier.size(48.dp)) {
            Icon(painterResource(R.drawable.menu), contentDescription = "Abrir menu", tint = MaterialTheme.colorScheme.onSurface)
        }
        Box(Modifier.weight(1f).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
            val today = state.home?.today
            if (today != null && state.home?.shift != null && !state.historyOpen) EarningsPill(today, todayOpen, onToday)
        }
        // Same width as the ☰, so the middle stays centered. With a shift: the conversations.
        if (state.home?.shift != null) ChatButton(state.chatUnread, onConversations, customers = state.hasCustomers)
        else Spacer(Modifier.size(48.dp))
    }
}

/**
 * Money to receive today. Tapping it drops the day's summary; nothing about past days is read before the
 * history. When a delivery adds to it, the value counts up, the pill gives a little bounce and a green
 * "+R$ 7,00" opens beside the value for a moment. The first value of the day just shows.
 */
@Composable
private fun EarningsPill(today: Today, open: Boolean, onOpen: () -> Unit) {
    val deliveries = if (today.deliveries == 1) "1 entrega" else "${today.deliveries} entregas"
    val motion = rememberMotion()
    val shown = remember { Animatable(today.totalCents.toFloat()) }
    val bounce = remember { Animatable(1f) }
    var gain by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(today.totalCents) {
        val from = shown.value.roundToInt()
        val to = today.totalCents
        if (!motion || to <= from) { shown.snapTo(to.toFloat()); gain = null; return@LaunchedEffect }
        gain = to - from
        launch {
            bounce.animateTo(1.1f, spring(dampingRatio = 0.4f, stiffness = 700f))
            bounce.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = 300f))
        }
        shown.animateTo(to.toFloat(), tween(EARNINGS_COUNT_MS, easing = FastOutSlowInEasing))
        delay(EARNINGS_GAIN_MS)
        gain = null
    }
    Surface(onClick = onOpen, shape = RoundedCornerShape(100.dp), color = PillColor, contentColor = Color.White,
        shadowElevation = 4.dp,
        modifier = Modifier.heightIn(min = 48.dp).graphicsLayer { scaleX = bounce.value; scaleY = bounce.value }.semantics {
            contentDescription = "A receber hoje: ${reais(today.totalCents)}, $deliveries. " +
                if (open) "Fechar o resumo do dia" else "Ver o resumo do dia"
        }) {
        Row(Modifier.padding(start = 18.dp, end = 14.dp, top = 10.dp, bottom = 10.dp).animateContentSize(),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            // Digits all the same width: the counting value never shakes the pill.
            Text(reais(shown.value.roundToInt()), fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"))
            AnimatedVisibility(gain != null, enter = fadeIn() + expandHorizontally(), exit = fadeOut() + shrinkHorizontally()) {
                Text("+${reais(gain ?: 0)}", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1,
                    modifier = Modifier.background(GreenFill, RoundedCornerShape(100.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
            }
            Icon(painterResource(if (open) R.drawable.expand_less else R.drawable.expand_more), contentDescription = null,
                modifier = Modifier.padding(horizontal = 5.dp).size(width = 10.dp, height = 7.dp))
        }
    }
}

private const val EARNINGS_COUNT_MS = 900
private const val EARNINGS_GAIN_MS = 1_400L

/**
 * The day's summary, dropped from the pill on the top line: what the day adds up to, its deliveries and
 * encosta, and the way into Ganhos. A tap on the dimmed rest of the screen, the pill again or back closes it.
 */
@Composable
fun TodaySheet(work: WorkController, open: Boolean, onClose: () -> Unit) {
    val state by work.state.collectAsState()
    val today = state.home?.today
    val available = today != null && state.home?.shift != null && !state.historyOpen
    // The shift ended or the history opened: nothing to drop down any more.
    LaunchedEffect(open, available) { if (open && !available) onClose() }
    val shown = open && available
    BackHandler(enabled = shown, onBack = onClose)
    val motion = rememberMotion()
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        AnimatedVisibility(shown, enter = if (motion) fadeIn() else EnterTransition.None,
            exit = if (motion) fadeOut() else ExitTransition.None) {
            Box(Modifier.fillMaxSize().background(Scrim)
                .clickable(interactionSource = null, indication = null, onClickLabel = "Fechar o resumo do dia", onClick = onClose))
        }
        AnimatedVisibility(shown,
            enter = if (motion) expandVertically(expandFrom = Alignment.Top) + fadeIn() else EnterTransition.None,
            exit = if (motion) shrinkVertically(shrinkTowards = Alignment.Top) + fadeOut() else ExitTransition.None) {
            Surface(color = MaterialTheme.colorScheme.surface, shadowElevation = 8.dp, shape = RoundedCornerShape(22.dp),
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp).widthIn(max = 456.dp).fillMaxWidth()) {
                Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (today != null) {
                        Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
                            Text("A receber hoje", fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            BigValue(reais(today.totalCents))
                        }
                        DayLine(entregasTotal(today.deliveries), reais(today.deliveryFeesCents))
                        DayLine("Encosta", reais(today.shiftFeeCents))
                    }
                    Secondary("Ver todos os ganhos", false) { onClose(); work.openHistory() }
                }
            }
        }
    }
}

/**
 * Asks Android, in its own small dialog, to let the app run without battery restriction: the shift's
 * alerts (next in line, route released) must ring with the screen off. Falls back to the app's settings page.
 */
@SuppressLint("BatteryLife") // Core function: a courier waiting in line must get the alert while the phone sleeps.
fun askBatteryExemption(context: Context) {
    val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${context.packageName}".toUri())
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri())
    try { context.startActivity(direct) }
    catch (_: ActivityNotFoundException) { try { context.startActivity(details) } catch (_: ActivityNotFoundException) { } }
}

/** The activity behind a Compose context, for "não perguntar de novo". */
private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

fun hasLocation(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

class WorkActions(
    val requestShift: (Store) -> Unit,
    val endShift: (Shift) -> Unit,
    val startRoute: (CourierRoute) -> Unit,
    /** Fixes what is off: asks for the permission or opens the phone's location switch. */
    val askLocation: () -> Unit = {},
    /** The permission is there and the phone's location switch is on. */
    val locationOn: Boolean = true,
    /** What is off, when [locationOn] is false; null means "the permission" for callers that only know that. */
    val locationProblem: LocationProblem? = null,
    val complete: (CourierRoute, Stop) -> Unit,
    /** A stop that asks for the customer's code (iFood's or the store's): opens the code card instead of "Entregue". */
    val openCode: (Stop) -> Unit = {},
    /** "Deslize ao chegar no cliente": the customer and iFood hear the courier is at the door. */
    val arrived: (CourierRoute, Stop) -> Unit = { _, _ -> },
    /** "Ir agora" on a stop of the list that failed and the store let the courier try again. */
    val goNow: (CourierRoute, Stop) -> Unit = { _, _ -> },
    /** "Ver itens do pedido": the order's items again (they open by themselves once at the door). */
    val showItems: (Stop) -> Unit = {},
    val fail: (CourierRoute, Stop, FailureReason, String) -> Unit,
    val arrive: (CourierRoute) -> Unit,
    /** Approved shift, on the way: "Cheguei na loja" puts the courier in line. */
    val arriveForShift: () -> Unit = {},
    val retry: () -> Unit,
    val openHistory: () -> Unit = {},
    /** The first thing off among what makes the phone ring in a pocket; null when it will ring. */
    val alertOff: AlertCheck? = null,
    val openAlerts: () -> Unit = {},
    /** The app's newer version, when there is one and no route in hand. */
    val update: UpdatePrompt? = null,
    /** Opens a geo: URI in the installed maps app. */
    val navigate: (String) -> Unit,
    /** The phone's latest GPS reading, if recent: the start of "Ver a rota inteira no Google Maps". */
    val position: () -> GpsPoint? = { null },
    val dial: (String) -> Unit,
    val invite: InviteActions = InviteActions(),
    /** The route's still map; null (the tutorial's pictures) draws the route without it. */
    val maps: RouteMaps? = null,
)

/** A store's invite: read its QR Code, type its code, then ask that store for a link. */
class InviteActions(
    val scan: () -> Unit = {},
    /** A code already normalized by [InviteLink.normalize]. */
    val enter: (String) -> Unit = {},
    val request: () -> Unit = {},
    val dismiss: () -> Unit = {},
    val retry: () -> Unit = {},
)

/**
 * geo: URI for a place, by its written address first: the maps app finds the house with its own data.
 * Our coordinates come from Mapbox and are approximate in Brazil (a few houses off, sometimes the corner),
 * and a bare coordinate makes Google label the pin with whatever address it thinks is there.
 * The coordinates are only used when there is no address to search.
 */
fun mapQuery(latitude: Double?, longitude: Double?, address: String): String = when {
    address.isNotBlank() -> "geo:0,0?q=${Uri.encode(address.trim())}"
    latitude != null && longitude != null -> "geo:$latitude,$longitude?q=$latitude,$longitude"
    else -> "geo:0,0"
}

/** Google Maps takes the destination plus at most 9 stops on the way in a directions link. */
private const val MAPS_ROUTE_STOPS = 10

/**
 * Google Maps directions from where the courier is through the deliveries still ahead, in the route's
 * order (the store's, the same the app follows), each by its written address like "Abrir navegação":
 * coordinates land on the wrong house number. Null with fewer than two deliveries ahead. Waze takes
 * one destination only, so this link is Google Maps' (the browser opens it without the app).
 *
 * [origin]: where the phone is. Without one, Google Maps opened cold (not in memory) starts from its own
 * location, still unknown, and keeps only the destination: the courier saw one address, then all of them
 * on the second tap. The courier's own position is a coordinate on purpose; the stops stay addresses.
 */
fun routeDirections(route: CourierRoute, origin: GpsPoint? = null): String? {
    val ahead = route.stops.filter { it.status in setOf("NEXT", "ON_ROUTE", "ASSIGNED") }
        .sortedWith(compareBy<Stop>({ it.deliveryId != route.nextDeliveryId }, { it.retryQueued }, { it.sequence }))
        .map { stopSearch(it.address, it.neighborhood) }
        .filter { it.isNotBlank() }
        .take(MAPS_ROUTE_STOPS)
    if (ahead.size < 2) return null
    val encode = { text: String -> java.net.URLEncoder.encode(text, "UTF-8").replace("+", "%20") }
    return "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
        (origin?.let { "&origin=${it.latitude}%2C${it.longitude}" } ?: "") +
        "&destination=" + encode(ahead.last()) +
        "&waypoints=" + ahead.dropLast(1).joinToString("%7C") { encode(it) }
}

/** What to search for a stop: street and number, then bairro, then the rest (city, CEP) as the provider wrote it. */
fun stopSearch(address: String, neighborhood: String?): String {
    val bairro = neighborhood?.trim().orEmpty()
    if (bairro.isEmpty() || address.contains(bairro, ignoreCase = true)) return address.trim()
    val comma = address.indexOf(',')
    return if (comma < 0) "${address.trim()}, $bairro"
    else "${address.substring(0, comma).trim()}, $bairro, ${address.substring(comma + 1).trim()}"
}

/** Início off the street and out of the line: the stores, a shift asked for or on its way, or the route being prepared. */
@Composable
internal fun WorkContent(state: WorkState, actions: WorkActions) {
    val home = state.home
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Feedback(state, refusalBelow = home?.route != null)
        state.invite?.let { InviteContent(it, state.busy, actions.invite) }
        when {
            home == null && state.loading -> Text("Carregando suas lojas e seu turno…")
            home == null -> Secondary("Tentar novamente", state.busy, onClick = actions.retry)
            home.route != null -> {
                RouteContent(home.route, home.shift, state.busy, actions, refusal = state.message)
                StationaryNotice()
            }
            home.shift != null -> when {
                home.shift.status == "AVAILABLE" -> ComingToTheStore(home.shift, state.busy, actions,
                    home.stores.find { it.restaurantId == home.shift.restaurantId })
                home.shift.status == "PENDING" -> PendingShift(home.shift, state.busy, actions)
                else -> Opening("Atualizando seu turno…", home.shift.restaurantName)
            }
            // With an invite open, its card is the one action: no second reader or code field below it.
            state.invite != null -> if (home.stores.isNotEmpty()) StoresContent(home.stores, state.busy, actions, inviting = true)
            else -> {
                // The store closed the day: the courier learns why the shift is gone.
                home.shiftEndedByStore?.let {
                    Box(Modifier.testTag("shift-ended-by-store")) { Banner(shiftEndedText(it), SoftCoral) }
                }
                StoresContent(home.stores, state.busy, actions)
            }
        }
    }
}

@Composable
private fun Banner(text: String, color: androidx.compose.ui.graphics.Color, content: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.onSurface) {
    Surface(color = color, contentColor = content, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
        Text(text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(14.dp).semantics { liveRegion = LiveRegionMode.Polite })
    }
}

@Composable
internal fun Card(tight: Boolean = false, content: @Composable () -> Unit) {
    Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = if (tight) 14.dp else 18.dp),
            verticalArrangement = Arrangement.spacedBy(if (tight) 12.dp else 16.dp)) { content() }
    }
}

@Composable
internal fun Heading(title: String, detail: String? = null, chip: String? = null) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, fontSize = 26.sp, lineHeight = 31.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
            detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        chip?.let {
            Surface(color = SoftGreen, contentColor = Green, shape = RoundedCornerShape(100.dp)) {
                Text(it, modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** A name and its value on one line. */
@Composable
internal fun DayLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, style = tabular())
    }
}

@Composable
private fun NavigationButton(title: String, hint: String, onClick: () -> Unit) {
    Surface(onClick = onClick, shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp)) {
        Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(painterResource(R.drawable.navigation_arrow), contentDescription = null, modifier = Modifier.size(22.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

// ---------------------------------------------------------------- route

@Composable
private fun RouteContent(route: CourierRoute, shift: Shift?, busy: Boolean, actions: WorkActions, withStops: Boolean = true,
    /** The last refusal, shown under the swipe that caused it. */
    refusal: String? = null) {
    var failing by remember(route.nextDeliveryId) { mutableStateOf(false) }
    val total = route.stops.size
    val storeName = route.store.name.ifBlank { shift?.restaurantName.orEmpty() }
    // On the street everything must fit without scrolling; before leaving, the screen scrolls anyway.
    val map = routeMap(route, actions.maps, actions, roomy = withStops)
    Card(tight = map.compact) {
        when (route.status) {
            "PREPARING" -> {
                Heading("Rota em preparação", "$storeName · ${entregas(total)}", if (route.pickupReleased) "Liberada" else null)
                val kit = routeKit(route)
                // With card or Pix on the route, the courier says they took the card machine before leaving.
                var tookMachine by rememberSaveable(route.routeId) { mutableStateOf(false) }
                if (route.pickupReleased) {
                    Banner("Retirada liberada. Pegue os pedidos e inicie a rota.", SoftGreen, Green)
                    TakeAlong(kit, tookMachine) { tookMachine = it }
                    if (kit.needsMachine && !tookMachine) {
                        Text("Marque que pegou a maquininha para iniciar a rota.", style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        SwipeToConfirm("Deslize para iniciar a rota", busy, SoftCoral, Coral, Coral, busyLabel = "Iniciando a rota…") { actions.startRoute(route) }
                    }
                    Refusal(refusal)
                } else {
                    Text("A loja está separando os pedidos. Aguarde a liberação da retirada.", style = MaterialTheme.typography.bodyLarge)
                    TakeAlong(kit, null)
                    Refusal(refusal)
                }
            }
            "RETURNING" -> {
                if (map.shown) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) { Heading("Volte para a loja", listOfNotNull(storeName, route.store.address).joinToString("\n")) }
                    route.store.address?.let { address ->
                        RoundAction("Navegar", R.drawable.navigation_arrow, GreenFill, Color.White) {
                            actions.navigate(mapQuery(route.store.latitude, route.store.longitude, address))
                        }
                    }
                } else Heading("Volte para a loja", storeName, "Retornando")
                Text(buildString {
                    append(entregues(route.delivered))
                    if (route.toReturn > 0) append(" · ${route.toReturn} para devolver na loja")
                }, style = MaterialTheme.typography.bodyLarge)
                LocationOff(actions)
                if (!map.shown) route.store.address?.let { address ->
                    NavigationButton("Navegar até a loja", address) {
                        actions.navigate(mapQuery(route.store.latitude, route.store.longitude, address))
                    }
                }
                Text("Com a localização ligada, a chegada é registrada sozinha. Sem ela, deslize abaixo.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                SwipeToConfirm("Deslize quando chegar na loja", busy, SoftCoral, Coral, Coral, busyLabel = "Registrando chegada…") { actions.arrive(route) }
                Refusal(refusal)
            }
            else -> {
                val progress = "Entrega ${minOf(route.settled + 1, total)} de $total"
                if (map.compact) {
                    // Under the map the title is one line: the map already says it is the route.
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(progress, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.semantics { heading() })
                        Box(Modifier.weight(1f)) { RouteProgress(route) }
                    }
                    LocationOff(actions)
                } else {
                    Heading("Minha rota", progress, "Em rota")
                    RouteProgress(route)
                    LocationOff(actions)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
                // Delivered (or reported): the stop stays a moment under a big ✓ "Entregue", then leaves to
                // the left, the way the thumb went, and the next one comes in from the right.
                val motion = rememberMotion()
                AnimatedContent(targetState = route.next, contentKey = { it?.deliveryId }, label = "next-stop",
                    transitionSpec = {
                        if (!motion) EnterTransition.None togetherWith ExitTransition.None
                        else (slideInHorizontally(tween(420, delayMillis = STOP_DONE_MS, easing = FastOutSlowInEasing)) { it / 2 } +
                            fadeIn(tween(320, delayMillis = STOP_DONE_MS))) togetherWith
                            (slideOutHorizontally(tween(380, delayMillis = STOP_DONE_MS, easing = FastOutSlowInEasing)) { -it / 2 } +
                                scaleOut(tween(380, delayMillis = STOP_DONE_MS), targetScale = 0.94f) +
                                fadeOut(tween(300, delayMillis = STOP_DONE_MS)))
                    }) { next ->
                    // The stop on its way out: how it ended, from the route as it is now.
                    val leaving = motion && transition.targetState == EnterExitState.PostExit
                    val ended = next?.let { n -> route.stops.find { it.deliveryId == n.deliveryId }?.status }
                    StopFrame(done = if (leaving && next != null && ended != null && ended !in OPEN_STOP) ended else null,
                        name = next?.customerName.orEmpty()) {
                        if (next == null) {
                            Text("A loja está decidindo o que fazer com a entrega que não deu certo. Sem resposta em 10 minutos, volte com o pedido para a loja.",
                                style = MaterialTheme.typography.bodyLarge)
                            Refusal(refusal)
                        } else if (failing) {
                            NextStop(next, route.store.address)
                            FailureForm(busy, onBack = { failing = false },
                                onSend = { reason, notes -> failing = false; actions.fail(route, next, reason, notes) })
                            Refusal(refusal)
                        } else {
                            NextStop(next, route.store.address, tight = map.shown,
                                navigate = { actions.navigate(mapQuery(next.latitude, next.longitude, stopSearch(next.address, next.neighborhood))) })
                            // One swipe, two steps: "cheguei" first, then "entregue". The GPS usually takes the
                            // first step alone at the door; the swipe covers a wrong pin or a weak signal. A server
                            // without arrivals (arrivalKnown false) goes straight to "entregue".
                            val arrived = !next.arrivalKnown || next.arrivedAt != null
                            if (next.arrivalKnown) ArrivalNote(next.arrivedAt)
                            // Orders from iFood or a printed receipt bring their items: they open alone at the door.
                            if (next.items.isNotEmpty()) {
                                val units = next.items.sumOf { it.quantity }
                                OutlinedButton(onClick = { actions.showItems(next) }, shape = RoundedCornerShape(16.dp),
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                    Text(if (units == 1) "Ver itens do pedido · 1 item" else "Ver itens do pedido · $units itens")
                                }
                            }
                            // A fresh swipe for each step: the thumb starts over instead of staying at the end.
                            key(arrived) {
                                when {
                                    !arrived -> SwipeToConfirm("Deslize ao chegar no cliente", busy,
                                        MaterialTheme.colorScheme.outlineVariant, MaterialTheme.colorScheme.onSurface,
                                        MaterialTheme.colorScheme.onSurface, busyLabel = "Avisando o cliente…") { actions.arrived(route, next) }
                                    // A code at the door (iFood's or the store's): the code card takes the swipe's place, same size and spot.
                                    next.codeRequired -> DeliveryCodeButton(busy) { actions.openCode(next) }
                                    // The swipe is the confirmation: no extra dialog between the courier and the next stop.
                                    else -> SwipeToConfirm("Deslize para confirmar a entrega", busy, SoftGreen, Green, Green,
                                        busyLabel = "Confirmando entrega…") { actions.complete(route, next) }
                                }
                            }
                            Refusal(refusal)
                            // A quiet link at the right, apart from the swipe: the exception never competes with
                            // "delivered". A stray tap only opens the reason form, which still needs "Enviar para a loja".
                            TextButton(onClick = { failing = true }, enabled = !busy,
                                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                                modifier = Modifier.align(Alignment.End).heightIn(min = 48.dp)) {
                                Text("Não consegui entregar", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
        // On the street the stops and the store's phone live in the bottom sheet.
        if (withStops) {
            if (route.stops.isNotEmpty()) StopList(route, actions, map)
            route.store.phone?.let { phone ->
                TextButton(onClick = { actions.dial(phone) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Ligar para a loja") }
            }
        }
    }
}

/** How long the finished stop stays on screen under its ✓ before the next one comes in. */
private const val STOP_DONE_MS = 650
private val OPEN_STOP = setOf("ON_ROUTE", "NEXT", "PENDING", "ASSIGNED")

/** The stop's content, and over it, on its way out, how it ended. */
@Composable
private fun StopFrame(done: String?, name: String, content: @Composable ColumnScope.() -> Unit) {
    Box {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { content() }
        if (done != null) StopDone(delivered = done == "DELIVERED", name = name, modifier = Modifier.matchParentSize())
    }
}

/** A big ✓ that springs in over the finished stop, with a confirming buzz, before it slides away. */
@Composable
private fun StopDone(delivered: Boolean, name: String, modifier: Modifier) {
    val haptics = LocalHapticFeedback.current
    val pop = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (delivered) haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        pop.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = 380f))
    }
    val back = if (delivered) SoftGreen else MaterialTheme.colorScheme.surfaceVariant
    Box(modifier.testTag("stop-done").background(back, RoundedCornerShape(16.dp)).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(24.dp)) {
            Box(Modifier.size(76.dp).graphicsLayer { scaleX = pop.value; scaleY = pop.value; alpha = pop.value.coerceIn(0f, 1f) }
                .background(if (delivered) GreenFill else MaterialTheme.colorScheme.onSurfaceVariant, CircleShape),
                contentAlignment = Alignment.Center) {
                Icon(painterResource(if (delivered) R.drawable.check else R.drawable.priority), contentDescription = null,
                    tint = Color.White, modifier = Modifier.size(if (delivered) 44.dp else 36.dp))
            }
            Text(if (delivered) "Entregue" else "Ocorrência enviada", style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.SemiBold, color = if (delivered) Green else MaterialTheme.colorScheme.onSurface)
            if (name.isNotBlank()) Text(name, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center)
        }
    }
}

/**
 * One segment per stop under "Minha rota": green once delivered, coral when it did not work out,
 * half green for the stop the courier is going to. Each segment fills as its stop ends.
 */
@Composable
private fun RouteProgress(route: CourierRoute) {
    val green = Green
    val coral = Coral
    val empty = MaterialTheme.colorScheme.outlineVariant
    Row(Modifier.fillMaxWidth().clearAndSetSemantics { }, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        route.stops.forEach { stop ->
            val target = when {
                stop.status == "DELIVERED" -> green
                stop.status in setOf("ATTEMPT_FAILED", "RETURN_TO_STORE", "CANCELLED") -> coral
                stop.deliveryId == route.nextDeliveryId -> green.copy(alpha = 0.35f)
                else -> empty
            }
            val color by animateColorAsState(target, tween(500, delayMillis = STOP_DONE_MS / 2), label = "stop-segment")
            Box(Modifier.weight(1f).height(6.dp).background(color, RoundedCornerShape(100.dp)))
        }
    }
}

/**
 * One line over the swipe: before arrival, that the GPS tells the customer alone; after it (GPS or
 * swipe), that the customer knows, and since when.
 */
@Composable
private fun ArrivalNote(arrivedAt: String?) {
    Row(Modifier.fillMaxWidth().testTag("arrived-at-door").semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (arrivedAt != null) {
            Icon(painterResource(R.drawable.check), contentDescription = null, tint = Green, modifier = Modifier.size(20.dp))
            Text(listOfNotNull("Cliente avisado que você chegou", clockTime(arrivedAt)).joinToString(" · "),
                style = MaterialTheme.typography.bodyMedium, color = Green, fontWeight = FontWeight.SemiBold)
        } else {
            Text("Perto da casa, o GPS avisa o cliente sozinho.", style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun DeliveryCodeButton(busy: Boolean, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = !busy, shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.buttonColors(containerColor = GreenFill, contentColor = Color.White),
        modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp)) {
        Text("Digitar código de entrega", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

/** False when the phone's "remove animations" setting is on: screens then change without movement. */
@Composable
internal fun rememberMotion(): Boolean {
    val context = LocalContext.current
    return remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
    }
}

/**
 * Without location the route goes on, but the store and the customer see no courier and the customer is not
 * told of the arrival: say so for as long as it lasts, with the button that fixes it.
 */
@Composable
private fun LocationOff(actions: WorkActions) {
    if (actions.locationOn) return
    LocationOffCard(actions.locationProblem ?: LocationProblem.NO_PERMISSION, actions.askLocation)
}

private fun entregas(count: Int) = if (count == 1) "1 entrega" else "$count entregas"
private fun entregues(count: Int) = if (count == 1) "1 entregue" else "$count entregues"
private fun novasTentativas(count: Int) = if (count == 1) "1 nova tentativa" else "$count novas tentativas"

/**
 * The stop: who and where in one card, with "Navegar" as a round button at its side ("Rota inteira"
 * is by the list of deliveries); then the deadline and the payment as a short list.
 */
@Composable
private fun NextStop(stop: Stop, storeAddress: String?, tight: Boolean = false, navigate: (() -> Unit)? = null) {
    Column(Modifier.testTag("next-stop"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(color = MaterialTheme.colorScheme.surfaceVariant, contentColor = MaterialTheme.colorScheme.onSurface,
            shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
            Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    stop.reference?.let {
                        Text("Pedido #$it", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text(stop.customerName, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                    // Short on screen; navigation and screen readers keep the whole address.
                    Text(shortAddress(stop.address, stop.neighborhood, storeAddress), style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { contentDescription = stop.address })
                    val details = listOfNotNull(stop.complement, stop.neighborhood, if (stop.attempts > 0) "${stop.attempts + 1}ª tentativa" else null)
                    if (details.isNotEmpty()) Text(details.joinToString(" · "), style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                navigate?.let { RoundAction("Navegar", R.drawable.navigation_arrow, GreenFill, Color.White, it) }
            }
        }
        StopFacts(stop, tight)
        stop.notes?.let {
            Surface(color = SoftCoral, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                Text("Observação: $it", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(12.dp))
            }
        }
    }
}

/** A round button with its name under it: the whole of it is the touch target. */
@Composable
internal fun RoundAction(label: String, icon: Int, background: Color, content: Color, onClick: () -> Unit) {
    Surface(onClick = onClick, shape = RoundedCornerShape(12.dp), color = Color.Transparent) {
        Column(Modifier.padding(horizontal = 4.dp, vertical = 2.dp).widthIn(min = 64.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.size(48.dp).background(background, CircleShape), contentAlignment = Alignment.Center) {
                Icon(painterResource(icon), contentDescription = null, tint = content, modifier = Modifier.size(22.dp))
            }
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/**
 * "Prazo" and "Pagamento" as two lines of one list; a line that needs attention takes its warning color.
 * [tight]: under the map they go side by side, unless the text is large, so the swipe keeps its place.
 */
@Composable
private fun StopFacts(stop: Stop, tight: Boolean = false) {
    Surface(color = MaterialTheme.colorScheme.surfaceVariant, contentColor = MaterialTheme.colorScheme.onSurface,
            shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
        val clock = rememberCountdown(stop.deadlineAt)
        if (tight && clock != null && LocalDensity.current.fontScale <= 1.15f) Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.weight(1f)) { DeadlineClock(clock) }
            VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            // The warning color fills its half to the bottom, whichever side is taller.
            Box(Modifier.weight(1f).fillMaxHeight().background(if (stop.payment?.collects == false) Color.Transparent else SoftAmber)) { PaymentLine(stop.payment) }
        } else Column {
            clock?.let {
                DeadlineClock(it)
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            PaymentLine(stop.payment)
        }
    }
}

/**
 * One line of [StopFacts]: a small label over the value, so a long value ("Cobrar R$ 45,90 no cartão")
 * keeps whole words at 320 dp and large text instead of squeezing beside the label.
 */
@Composable
private fun FactLine(label: String, value: String, valueColor: Color, background: Color, tag: String, detail: String? = null) {
    Column(Modifier.fillMaxWidth().background(background).padding(horizontal = 14.dp, vertical = 10.dp).testTag(tag)
        .semantics(mergeDescendants = true) { }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelLarge,
            color = if (background == Color.Transparent) MaterialTheme.colorScheme.onSurfaceVariant else valueColor)
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = valueColor)
        detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = valueColor) }
    }
}

/** The deadline as a countdown, ticking every 15 seconds; null when the order has no deadline. */
@Composable
internal fun rememberCountdown(deadlineAt: String?): Countdown? {
    if (deadlineAt == null) return null
    val now by produceState(Instant.now(), deadlineAt) {
        while (true) { delay(15_000); value = Instant.now() }
    }
    return countdown(deadlineAt, now)
}

/** The deadline in the store panel's colors, on the text only: green, orange at 10 minutes, red at 5 and when late. */
@Composable
private fun DeadlineClock(clock: Countdown) {
    // Only the text changes color; the line keeps the list's background ("Atrasado…" says late in words).
    FactLine("Prazo", clock.text, deadlineColor(clock.tone), Color.Transparent, "deadline-clock")
}
@Composable
internal fun deadlineColor(tone: DeadlineTone): Color = when (tone) {
    DeadlineTone.ON_TIME -> Green
    DeadlineTone.NEAR -> Amber
    DeadlineTone.CRITICAL, DeadlineTone.LATE -> Coral
}

/**
 * At the door, before the swipe: already paid (nothing to collect), or how much and how. Big enough
 * to read at arm's length; an order without a payment says to check with the store.
 */
@Composable
private fun PaymentLine(payment: StopPayment?) {
    val paid = payment?.collects == false
    FactLine("Pagamento", paymentTitle(payment), if (paid) Green else Amber,
        if (paid) Color.Transparent else SoftAmber, "stop-payment", detail = paymentDetail(payment))
}

/**
 * "Leve com você": the card machine and the change the route needs, before the courier leaves the
 * store. [tookMachine] null only shows it (pickup not released yet); otherwise the courier ticks
 * "Peguei a maquininha" before the start swipe appears.
 */
@Composable
private fun TakeAlong(kit: RouteKit, tookMachine: Boolean?, onTook: (Boolean) -> Unit = {}) {
    if (kit.isEmpty) return
    Surface(color = SoftCoral, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, Coral),
        modifier = Modifier.fillMaxWidth().testTag("take-along")) {
        Column(Modifier.padding(start = 14.dp, top = 12.dp, end = 14.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Leve com você", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() })
            kitLines(kit).forEach { Text(it, style = MaterialTheme.typography.bodyLarge) }
            if (kit.needsMachine && tookMachine != null) {
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .toggleable(value = tookMachine, role = Role.Checkbox, onValueChange = onTook),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Checkbox(checked = tookMachine, onCheckedChange = null)
                    Text("Peguei a maquininha", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun StopList(route: CourierRoute, actions: WorkActions, map: RouteMapEntry) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Entregas da rota", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f).semantics { heading() })
            WholeRouteButton(route, actions)
        }
        if (map.shown) StopsOnMap(route, map.open) else StopRows(route)
    }
}

/**
 * "Rota inteira": every delivery still ahead in one Google Maps trip, in the route's order. Beside
 * "Entregas da rota", where the list of those deliveries lives; nothing with fewer than two ahead.
 */
@Composable
private fun WholeRouteButton(route: CourierRoute, actions: WorkActions) {
    val directions = routeDirections(route) ?: return
    Surface(onClick = { actions.navigate(routeDirections(route, actions.position()) ?: directions) },
        shape = RoundedCornerShape(100.dp), color = MaterialTheme.colorScheme.surfaceVariant,
        contentColor = MaterialTheme.colorScheme.onSurface, modifier = Modifier.heightIn(min = 48.dp)) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(painterResource(R.drawable.route_all), contentDescription = null, modifier = Modifier.size(18.dp))
            Text("Rota inteira", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** The stops in the route's order. [onGoNow]: on the street, "Ir agora" under the ones that may be made before their turn. */
@Composable
private fun StopRows(route: CourierRoute, busy: Boolean = false, onGoNow: ((Stop) -> Unit)? = null) {
    // Read at arm's length, often in the sun: the address is body size, not fine print.
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        route.stops.forEach { stop ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(stop.customerName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(listOfNotNull(shortAddress(stop.address, stop.neighborhood, route.store.address), stop.neighborhood)
                        .joinToString(" · "), style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.semantics { contentDescription = listOfNotNull(stop.address, stop.neighborhood).joinToString(", ") })
                    Text(paymentTitle(stop.payment), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold,
                        color = if (stop.payment?.collects == false) Green else Coral)
                    if (onGoNow != null && canGoNow(route, stop)) {
                        Box(Modifier.padding(top = 6.dp)) {
                            MiniButton("Ir agora", enabled = !busy, name = "Ir agora na entrega de ${stop.customerName}") { onGoNow(stop) }
                        }
                    }
                }
                Text(stopLabel(stop), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                    color = if (stop.status == "NEXT") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/**
 * The failure report in place of the stop's actions, not in a dialog: the keyboard has the
 * whole screen, also at 320 px with large font, and the stop stays visible above it.
 */
@Composable
private fun FailureForm(busy: Boolean, onBack: () -> Unit, onSend: (FailureReason, String) -> Unit) {
    var reason by remember { mutableStateOf<FailureReason?>(null) }
    var notes by remember { mutableStateOf("") }
    val trimmed = notes.trim()
    val valid = reason != null && trimmed.length <= 500 && (reason != FailureReason.OTHER || trimmed.length >= 3)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Text("Por que não deu para entregar?", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() })
        Column(Modifier.selectableGroup()) {
            FailureReason.entries.forEach { option ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .selectable(selected = reason == option, onClick = { reason = option }, role = Role.RadioButton),
                    verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = reason == option, onClick = null)
                    Spacer(Modifier.width(8.dp))
                    Text(option.label, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        OutlinedTextField(value = notes, onValueChange = { if (it.length <= 500) notes = it },
            label = { Text(if (reason == FailureReason.OTHER) "O que aconteceu? (obrigatório)" else "Detalhes para a loja (opcional)") },
            modifier = Modifier.fillMaxWidth())
        Text("A loja decide se você tenta de novo, devolve o pedido ou cancela.", style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Button(onClick = { reason?.let { onSend(it, trimmed) } }, enabled = valid && !busy, shape = RoundedCornerShape(16.dp),
            colors = filledButton(), modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
            Text("Enviar para a loja", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        }
        Secondary("Voltar", busy, onClick = onBack)
    }
}
