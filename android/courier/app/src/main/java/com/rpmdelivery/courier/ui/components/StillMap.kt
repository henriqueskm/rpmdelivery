package com.rpmdelivery.courier.ui.components

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.ui.theme.Pick
import com.rpmdelivery.courier.work.CourierRoute
import com.rpmdelivery.courier.work.MapKind
import com.rpmdelivery.courier.work.MapPoint
import com.rpmdelivery.courier.work.MapStatus
import com.rpmdelivery.courier.work.RouteMap
import com.rpmdelivery.courier.work.RouteMaps
import com.rpmdelivery.courier.work.Stop
import com.rpmdelivery.courier.work.mapPoints
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToInt

// Over the streets the pins keep the same colors in light and dark, always with a ring around them.
private val PinInk = Color(0xFF131A16)
private val PinWarning = Color(0xFF854400)

/** The map's image is dark or light like the screen around it. */
@Composable
internal fun darkMap(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.5f

/** Asks for the image of this space and follows it. Null while the space has no size yet. */
@Composable
internal fun rememberRouteMap(maps: RouteMaps, route: CourierRoute, kind: MapKind, width: Int, height: Int): MapStatus? {
    val dark = darkMap()
    val all by maps.status.collectAsState()
    val points = remember(route) { route.mapPoints() }
    LaunchedEffect(route.routeId, points, kind, dark, width, height) {
        if (width > 0 && height > 0) maps.load(route, kind, dark, width, height)
    }
    return all[maps.name(route.routeId, kind, dark)]
}

/** Null when the phone cannot open the image: the screen goes on as if there was none. */
internal fun decodeMap(image: ByteArray): ImageBitmap? =
    runCatching { BitmapFactory.decodeByteArray(image, 0, image.size)?.asImageBitmap() }.getOrNull()

/** An image already open, ready to be drawn. */
internal class Streets(val map: RouteMap, val picture: ImageBitmap)

/**
 * The streets as one still image with the store and the numbered stops over it: nothing here moves by itself
 * or reads the GPS. A small map only shows; with a [lens] it is the large one: two fingers (or two taps) zoom in,
 * the pins keep their size and end in a tip at the exact place, and each one is a button for [onPick].
 * [closeUp]: the sharp image of the place being looked at, over the first one.
 */
@Composable
internal fun StillMap(streets: Streets, route: CourierRoute, modifier: Modifier = Modifier, lens: MapLens? = null,
    closeUp: Streets? = null, picked: String? = null, onPick: (String) -> Unit = {}) {
    val scope = rememberCoroutineScope()
    BoxWithConstraints(modifier.clipToBounds().then(if (lens != null) Modifier.zoomable(lens, scope) else Modifier), contentAlignment = Alignment.Center) {
        val map = streets.map
        val cover = map.scale(maxWidth.value, maxHeight.value)
        val density = LocalDensity.current.density
        lens?.fit(constraints.maxWidth, constraints.maxHeight, map, cover, density)
        Picture(streets, lens) { Offset.Zero to cover }
        closeUp?.let { near ->
            val center = map.frame.offset(MapPoint(null, near.map.frame.longitude, near.map.frame.latitude))
            Picture(near, lens) { Offset(center.x, center.y) * (cover * density) to cover * 2f.pow((map.frame.zoom - near.map.frame.zoom).toFloat()) }
        }
        val points = remember(route) { route.mapPoints() }
        // In pixels from the center of the space, before the pan (a pan moves them all without counting again).
        val places by remember(points, map, cover, density, lens) {
            derivedStateOf {
                val wanted = points.map { map.frame.offset(it).let { at -> Offset(at.x, at.y) * (cover * density * (lens?.zoom ?: 1f)) } }
                // The small map has no tips: whole pins side by side, always towards the middle, so none leaves the image.
                if (lens != null) apart(wanted, touching = 14 * density) { Offset(0f, -40 * density) }
                else apart(wanted, touching = 26 * density) { Offset(if (it.x > 0) -30 * density else 30 * density, 0f) }
            }
        }
        points.forEachIndexed { i, (deliveryId) ->
            val place = Modifier.offset {
                val at = (places.getOrNull(i) ?: Offset.Zero) + (lens?.pan ?: Offset.Zero)
                IntOffset(at.x.roundToInt(), at.y.roundToInt())
            }
            val index = route.stops.indexOfFirst { it.deliveryId == deliveryId }
            if (deliveryId == null) StorePin(route.status == "RETURNING", large = lens != null, place.zIndex(1f))
            else if (index >= 0) {
                val stop = route.stops[index]
                val next = deliveryId == route.nextDeliveryId
                val order = place.zIndex(if (deliveryId == picked) 5f else if (next) 4f else if (stop.open) 3f else 2f)
                if (lens == null) Box(order) { StopNumber(index + 1, stop, next, if (next) 36.dp else if (stop.open) 28.dp else 24.dp, onMap = true) }
                // The whole box is the touch target, larger than the pin; its bottom is the place itself.
                else Box(order.offset(y = (-PIN_HEIGHT / 2).dp).size(48.dp, PIN_HEIGHT.dp)
                    .clickable(interactionSource = null, indication = null, role = Role.Button) { onPick(deliveryId) }
                    .semantics { contentDescription = "Entrega ${index + 1}: ${stop.customerName}"; selected = deliveryId == picked },
                    contentAlignment = Alignment.BottomCenter) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        StopNumber(index + 1, stop, next, if (next) 36.dp else if (stop.open) 30.dp else 26.dp, onMap = true, picked = deliveryId == picked)
                        // White around the colors; the white pins take the ink, except over dark streets, where it would vanish.
                        if (stop.open && !next) (if (darkMap()) Color.White else PinInk).let { Tip(it, it) }
                        else Tip(Color.White, if (next) CoralFill else if (stop.status == "DELIVERED") GreenFill else PinWarning)
                    }
                }
            }
        }
    }
}
private const val PIN_HEIGHT = 60

/** One image under the [lens]. [place]: its center (pixels from the center of the space) and its size, before the lens. */
@Composable
private fun Picture(streets: Streets, lens: MapLens?, place: () -> Pair<Offset, Float>) {
    Image(streets.picture, contentDescription = null, contentScale = ContentScale.FillBounds,
        modifier = Modifier.requiredSize(streets.map.width.dp, streets.map.height.dp).graphicsLayer {
            val (center, size) = place()
            val zoom = lens?.zoom ?: 1f
            val pan = lens?.pan ?: Offset.Zero
            scaleX = size * zoom; scaleY = size * zoom
            // Far from the zoom it was drawn for, a close-up is only a patch of tiny streets.
            alpha = if (size * zoom < 0.5f) 0f else 1f
            translationX = center.x * zoom + pan.x; translationY = center.y * zoom + pan.y
        })
}

private fun Modifier.zoomable(lens: MapLens, scope: CoroutineScope) = pointerInput(lens) {
    detectTransformGestures { at, pan, zoom, _ -> lens.move(at - Offset(size.width / 2f, size.height / 2f), pan, zoom) }
}.pointerInput(lens) {
    detectTapGestures(onDoubleTap = { at ->
        val from = at - Offset(size.width / 2f, size.height / 2f)
        scope.launch { if (lens.near) lens.whole() else lens.approach((from - lens.pan) / lens.zoom) }
    })
}.pointerInput(lens) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false)
        lens.held = true
        try { do { val event = awaitPointerEvent(PointerEventPass.Final) } while (event.changes.any { it.pressed }) }
        finally { lens.held = false }
    }
}

private val Stop.open: Boolean get() = status in setOf("NEXT", "ON_ROUTE", "ASSIGNED")

/** Two orders in the same building, or one next to the store: the second pin goes one [step] aside, so none hides another. */
private fun apart(places: List<Offset>, touching: Float, step: (Offset) -> Offset): List<Offset> {
    val placed = mutableListOf<Offset>()
    places.forEach { wanted ->
        var at = wanted
        val aside = step(wanted)
        while (placed.any { abs(it.x - at.x) < touching && abs(it.y - at.y) < touching }) at += aside
        placed += at
    }
    return placed
}

/** The stop's number, the same on the map and in the lists: orange for the next one, ✓ delivered, ! not delivered. */
@Composable
internal fun StopNumber(number: Int, stop: Stop, next: Boolean, size: Dp = 30.dp, onMap: Boolean = false, picked: Boolean = false) {
    val fill = when {
        next -> CoralFill
        stop.open -> if (onMap) Color.White else MaterialTheme.colorScheme.onSurface
        stop.status == "DELIVERED" -> GreenFill
        else -> PinWarning
    }
    val ink = when {
        next || !stop.open -> Color.White
        onMap -> PinInk
        else -> MaterialTheme.colorScheme.surface
    }
    Box((if (picked) Modifier.border(3.dp, Pick, CircleShape).padding(3.dp) else Modifier)
        .then(if (onMap) Modifier.shadow(3.dp, CircleShape).background(if (stop.open && !next) PinInk else Color.White, CircleShape).padding(2.dp) else Modifier)
        .size(size).background(fill, CircleShape).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        if (stop.status == "DELIVERED") Icon(painterResource(R.drawable.check), contentDescription = null, tint = ink, modifier = Modifier.size(size * 0.62f))
        // A symbol, not a text to read: the same size whatever the phone's font size.
        else Text(if (stop.open || next) "$number" else "!", color = ink, fontWeight = FontWeight.Bold, maxLines = 1,
            fontSize = with(LocalDensity.current) { (size * 0.5f).toSp() }, lineHeight = with(LocalDensity.current) { (size * 0.6f).toSp() })
    }
}

/** The end of a pin: its point is the exact place. [ring] goes around [fill], as in the circle above it. */
@Composable
private fun Tip(ring: Color, fill: Color) = Box(Modifier.size(16.dp, 12.dp).drawBehind {
    fun triangle(inset: Float) = Path().apply {
        moveTo(inset, -2.dp.toPx()); lineTo(size.width - inset, -2.dp.toPx()); lineTo(size.width / 2, size.height - inset * 1.6f); close()
    }
    drawPath(triangle(0f), ring)
    if (fill != ring) drawPath(triangle(2.5.dp.toPx()), fill)
})

/** "Loja" with its tip on the [large] map; on the small one, a round pin like the others. */
@Composable
private fun StorePin(next: Boolean, large: Boolean, modifier: Modifier) {
    val fill = if (next) CoralFill else PinInk
    if (!large) return Box(modifier.shadow(3.dp, CircleShape).background(Color.White, CircleShape).padding(2.dp).size(26.dp)
        .background(fill, CircleShape).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        Icon(painterResource(R.drawable.line_store), contentDescription = null, tint = Color.White, modifier = Modifier.size(15.dp))
    }
    val shape = RoundedCornerShape(9.dp)
    Column(modifier.offset(y = (-STORE_PIN_HEIGHT / 2).dp).clearAndSetSemantics { },
        horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.shadow(3.dp, shape).background(Color.White, shape).padding(2.dp).clip(RoundedCornerShape(7.dp))
            .background(fill).padding(horizontal = 9.dp, vertical = 4.dp)) {
            Text("Loja", color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1,
                fontSize = with(LocalDensity.current) { 13.dp.toSp() }, lineHeight = with(LocalDensity.current) { 16.dp.toSp() })
        }
        Tip(Color.White, fill)
    }
}
private const val STORE_PIN_HEIGHT = 40
