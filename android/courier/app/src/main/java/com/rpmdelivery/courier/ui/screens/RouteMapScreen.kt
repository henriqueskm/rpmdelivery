package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.DialogBars
import com.rpmdelivery.courier.ui.components.Forward
import com.rpmdelivery.courier.ui.components.LivePins
import com.rpmdelivery.courier.ui.components.LocalLiveStreets
import com.rpmdelivery.courier.ui.components.MapCamera
import com.rpmdelivery.courier.ui.components.Primary
import com.rpmdelivery.courier.ui.components.RoundButton
import com.rpmdelivery.courier.ui.components.StillMap
import com.rpmdelivery.courier.ui.components.StopNumber
import com.rpmdelivery.courier.ui.components.Streets
import com.rpmdelivery.courier.ui.components.darkMap
import com.rpmdelivery.courier.ui.components.decodeMap
import com.rpmdelivery.courier.ui.components.pinAt
import com.rpmdelivery.courier.ui.components.rememberRouteMap
import com.rpmdelivery.courier.ui.theme.Amber
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.LiveMapAccess
import com.rpmdelivery.courier.work.MapFrame
import com.rpmdelivery.courier.work.MapPoint
import com.rpmdelivery.courier.work.MapStatus
import com.rpmdelivery.courier.work.RouteMaps
import com.rpmdelivery.courier.work.Stop
import com.rpmdelivery.courier.work.mapPoints
import com.rpmdelivery.courier.work.paymentTitle
import com.rpmdelivery.courier.work.shortAddress
import com.rpmdelivery.courier.work.stopLabel
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/** The strip's shape, wide and low, so the stop below it keeps its place on the screen. */
private const val STRIP_SHAPE = 358f / 164f
/** Below this height, without the phone's own bars and with its text size counted in, the swipe would leave the screen: a button instead. */
private const val ROOM_FOR_STRIP = 770

/**
 * The map on the route's screen. [shown]: its strip is there. [compact]: something of it is, so the card below
 * gives up its title. [open]: the full screen, at a stop or at the next one.
 */
internal class RouteMapEntry(val shown: Boolean, val compact: Boolean, val open: (Stop?) -> Unit)

/**
 * The still map over the route's card, and the full screen it opens, with the live one. Without an image (no signal, a server
 * without the function, no pins) nothing is drawn and [RouteMapEntry.shown] is false: the route's screen stays
 * as it was. [roomy]: the screen scrolls anyway, so the strip shows on small phones too.
 */
@Composable
internal fun routeMap(route: CourierRoute, maps: RouteMaps?, actions: WorkActions, roomy: Boolean): RouteMapEntry {
    if (maps == null || route.mapPoints().none { it.deliveryId != null }) return RouteMapEntry(shown = false, compact = false) { }
    var open by rememberSaveable(route.routeId) { mutableStateOf(false) }
    var at by rememberSaveable(route.routeId) { mutableStateOf<String?>(null) }
    val show = { stop: Stop? -> at = stop?.deliveryId; open = true }
    if (open) RouteMapScreen(route, maps, at, actions, onClose = { open = false })
    val density = LocalDensity.current
    val bars = WindowInsets.safeDrawing.let { it.getTop(density) + it.getBottom(density) }
    val height = with(density) { (LocalWindowInfo.current.containerSize.height - bars).toDp().value / fontScale }
    val strip = roomy || height >= ROOM_FOR_STRIP
    val shown = if (strip) mapStrip(route, maps, show) else { MapButton { show(null) }; false }
    return RouteMapEntry(shown, compact = shown || !strip, show)
}

/** True while the map is on the screen or on its way. */
@Composable
private fun mapStrip(route: CourierRoute, maps: RouteMaps, onOpen: (Stop?) -> Unit): Boolean {
    var missing by remember(route.routeId) { mutableStateOf(false) }
    val shape = RoundedCornerShape(20.dp)
    // Missing, it still measures the space: a later try may bring the image.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = maxWidth.value.roundToInt()
        val status = rememberRouteMap(maps, route, width, (width / STRIP_SHAPE).roundToInt())
        val map = (status as? MapStatus.Ready)?.map
        val streets = remember(map) { map?.let { found -> decodeMap(found.image)?.let { Streets(found, it) } } }
        val none = status == MapStatus.Missing || (map != null && streets == null)
        LaunchedEffect(none) { missing = none }
        if (!none) Box(Modifier.fillMaxWidth().aspectRatio(STRIP_SHAPE).clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClickLabel = "Ver o mapa grande", role = Role.Button) { onOpen(null) }.testTag("route-map")
            .semantics(mergeDescendants = true) { contentDescription = "Mapa da rota" }) {
            if (streets != null) {
                StillMap(streets, route, Modifier.fillMaxSize())
                MapCredits()
                Box(Modifier.align(Alignment.TopEnd).padding(8.dp).shadow(3.dp, RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp)).size(36.dp), contentAlignment = Alignment.Center) {
                    Icon(painterResource(R.drawable.line_expand), contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(20.dp))
                }
            }
        }
    }
    return !missing
}

/** On a small phone, or with very large text: the map one tap away, without pushing the swipe off the screen. */
@Composable
private fun MapButton(onOpen: () -> Unit) {
    Surface(onClick = onOpen, shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(painterResource(R.drawable.line_place), contentDescription = null, modifier = Modifier.size(20.dp))
            Text("Ver as entregas no mapa", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Forward()
        }
    }
}

/** Before leaving: the deliveries with the numbers of the map; a tap opens the map at that one. */
@Composable
internal fun StopsOnMap(route: CourierRoute, onOpen: (Stop) -> Unit) {
    Column {
        route.stops.forEachIndexed { index, stop ->
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).clickable(onClickLabel = "Ver no mapa", role = Role.Button) { onOpen(stop) }
                .padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StopNumber(index + 1, stop, next = false)
                Column(Modifier.weight(1f)) {
                    Text(stop.customerName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(listOfNotNull(shortAddress(stop.address, stop.neighborhood, route.store.address), stop.neighborhood).joinToString(" · "),
                        style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Forward()
            }
        }
    }
}

/**
 * The route's map in full screen, a real one: it moves under the courier's fingers, with every street sharp. It is
 * there only while this screen is, and never follows the phone or reads the GPS. Below it one card per delivery, side by side: swiping them marks the pin, tapping a pin brings its card. "Navegar" opens the courier's own maps app, as everywhere.
 */
@Composable
internal fun RouteMapScreen(route: CourierRoute, maps: RouteMaps, startAt: String?, actions: WorkActions, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DialogBars()
        val returning = route.status == "RETURNING"
        val pages = if (returning) emptyList() else route.stops
        val first = pages.indexOfFirst { it.deliveryId == (startAt ?: route.nextDeliveryId) }.coerceAtLeast(0)
        val count by rememberUpdatedState(pages.size)
        val pager = rememberPagerState(initialPage = first) { count }
        val scope = rememberCoroutineScope()
        val motion = rememberMotion()
        suspend fun turnTo(deliveryId: String?) {
            val page = pages.indexOfFirst { it.deliveryId == deliveryId }
            if (page >= 0 && page != pager.currentPage) { if (motion) pager.animateScrollToPage(page) else pager.scrollToPage(page) }
        }
        // The next delivery changed while the map was open: its card comes to the front.
        var following by remember { mutableStateOf(route.nextDeliveryId) }
        LaunchedEffect(route.nextDeliveryId) {
            if (route.nextDeliveryId != following) { following = route.nextDeliveryId; turnTo(route.nextDeliveryId) }
        }
        Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
            Column(Modifier.systemBarsPadding().testTag("route-map-full"), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    BigMap(route, maps, picked = pages.getOrNull(pager.targetPage)?.deliveryId) { id -> scope.launch { turnTo(id) } }
                    RoundButton(R.drawable.line_back, "Fechar o mapa", Modifier.padding(12.dp).shadow(4.dp, CircleShape), onClick = onClose)
                }
                Box(Modifier.widthIn(max = 480.dp).padding(top = 12.dp, bottom = 16.dp)) {
                    if (returning) StoreCard(route, actions, Modifier.padding(horizontal = 16.dp))
                    else HorizontalPager(pager, contentPadding = PaddingValues(start = 16.dp, end = if (count > 1) 36.dp else 16.dp),
                        pageSpacing = 10.dp, verticalAlignment = Alignment.Top) { page ->
                        pages.getOrNull(page)?.let { StopCard(route, it, page + 1, actions, onClose) }
                    }
                }
            }
        }
    }
}

/** The large map: zooming in on a stop brings the sharper image of its streets, once. */
/** The streets, drawn by the phone, with the pins and the zoom button over them. */
@Composable
private fun BigMap(route: CourierRoute, maps: RouteMaps, picked: String?, onPick: (String) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        val points = remember(route) { route.mapPoints() }
        val whole = remember(points, maxWidth, maxHeight) { MapFrame.around(points, maxWidth.value, maxHeight.value) }
        val camera = remember(route.routeId) { MapCamera(whole) }
        var streets by remember { mutableStateOf<Boolean?>(null) }
        val access by produceState<LiveMapAccess?>(null, route.routeId) { value = maps.access(route.routeId) { streets = false } }
        access?.let { ready ->
            val density = LocalDensity.current.density
            LocalLiveStreets.current.Draw(ready, darkMap(), camera, onTap = { at -> pinAt(route, camera.frame, at, density, picked)?.let(onPick) },
                onStreets = { streets = it }, Modifier.fillMaxSize())
        }
        if (streets == true) LivePins(route, camera, picked, Modifier.fillMaxSize(), onPick)
        else Hint(if (streets == null) "Abrindo o mapa…" else "O mapa não abriu agora. As entregas continuam aqui embaixo.")

        val near by remember(camera, whole) { derivedStateOf { camera.frame.zoom >= whole.zoom + NEAR } }
        /** Close enough to read the street of a stop. */
        fun close(deliveryId: String?): MapFrame? = points.find { it.deliveryId == deliveryId && deliveryId != null }
            ?.let { MapFrame(it.longitude, it.latitude, if (near) camera.frame.zoom else max(CLOSE_ZOOM, whole.zoom + 1)) }
        // Another card while looking up close: the map goes to that delivery.
        var last by remember(camera) { mutableStateOf(picked) }
        LaunchedEffect(picked) {
            if (picked != last && near) close(picked)?.let(camera::goTo)
            last = picked
        }
        // Slid away from the route, the way back is the same button.
        val away by remember(camera, whole) { derivedStateOf { near || camera.frame.offset(MapPoint(null, whole.longitude, whole.latitude))
            .let { abs(it.x) > maxWidth.value / 3 || abs(it.y) > maxHeight.value / 3 } } }
        val at = close(picked)
        if (streets == true && (at != null || away)) {
            RoundButton(if (away) R.drawable.line_zoom_out else R.drawable.line_zoom_in, if (away) "Ver a rota toda" else "Ver a entrega de perto",
                Modifier.align(Alignment.TopEnd).padding(12.dp).shadow(4.dp, CircleShape)) { camera.goTo(if (away) whole else at ?: whole) }
        }
    }
}
/** This many zoom levels past the whole route, it is one place being looked at. */
private const val NEAR = 0.7
private const val CLOSE_ZOOM = 16.9

/** Mapbox's logo and credits, whole over the image, as its terms ask. Over the large map, Mapbox draws its own. */
@Composable
private fun BoxScope.MapCredits() {
    Image(painterResource(R.drawable.mapbox_logo), contentDescription = "Mapbox", modifier = Modifier.align(Alignment.BottomStart).padding(8.dp))
    Text("© Mapbox © OpenStreetMap", fontSize = 9.sp, lineHeight = 14.sp, color = MaterialTheme.colorScheme.onSurface,
        modifier = Modifier.align(Alignment.BottomEnd)
            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.7f)).padding(start = 6.dp, end = 12.dp, top = 3.dp, bottom = 3.dp))
}

@Composable
private fun Hint(text: String) = Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
    textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 40.dp))

@Composable
private fun MapCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 1.dp, modifier = modifier.fillMaxWidth()) {
        // One height for every card, so the map above does not change size from one to the other.
        Column(Modifier.heightIn(min = 148.dp).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
    }
}

@Composable
private fun StopCard(route: CourierRoute, stop: Stop, number: Int, actions: WorkActions, onClose: () -> Unit) {
    val next = stop.deliveryId == route.nextDeliveryId
    val ahead = stop.status in setOf("NEXT", "ON_ROUTE", "ASSIGNED")
    MapCard(Modifier.testTag("map-card-$number")) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            StopNumber(number, stop, next)
            Column(Modifier.weight(1f)) {
                Text(stop.customerName, fontSize = 19.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(shortAddress(stop.address, stop.neighborhood, route.store.address), style = MaterialTheme.typography.bodyLarge,
                    // Never cut: the house number is at the end.
                    modifier = Modifier.semantics { contentDescription = stop.address })
                listOfNotNull(stop.complement, stop.neighborhood).takeIf { it.isNotEmpty() }?.let {
                    Text(it.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (ahead) NavigateTo(stop.customerName) {
                actions.navigate(mapQuery(stop.latitude, stop.longitude, stopSearch(stop.address, stop.neighborhood)))
            }
        }
        when {
            !ahead -> Text(stopLabel(stop), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                color = if (stop.status == "DELIVERED") Green else Amber)
            next && stop.arrivedAt != null -> Primary("Você chegou. Ver a entrega", false, onClick = onClose)
            else -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                rememberCountdown(stop.deadlineAt)?.let {
                    Text(it.text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = deadlineColor(it.tone))
                }
                Text(paymentTitle(stop.payment), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                    color = if (stop.payment?.collects == false) Green else Amber)
            }
        }
    }
}

/** On the way back there is one place to go. */
@Composable
private fun StoreCard(route: CourierRoute, actions: WorkActions, modifier: Modifier) = MapCard(modifier) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(30.dp).background(CoralFill, CircleShape), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.line_store), contentDescription = null, tint = Color.White, modifier = Modifier.size(17.dp))
        }
        Column(Modifier.weight(1f)) {
            Text("Volte para a loja", fontSize = 19.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
            Text(route.store.name, style = MaterialTheme.typography.bodyLarge)
            route.store.address?.let { Text(shortAddress(it, null, it), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        route.store.address?.let { address ->
            NavigateTo("a loja") { actions.navigate(mapQuery(route.store.latitude, route.store.longitude, address)) }
        }
    }
}

/** The same round "Navegar" of the route's card, saying to whom for who cannot see the card. */
@Composable
private fun NavigateTo(place: String, onClick: () -> Unit) = Box(Modifier.semantics(mergeDescendants = true) { contentDescription = "Navegar até $place" }) {
    RoundAction("Navegar", R.drawable.navigation_arrow, GreenFill, Color.White, onClick)
}
