package com.rpmdelivery.courier.ui.components

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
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
import com.rpmdelivery.courier.work.MapFrame
import com.rpmdelivery.courier.work.MapPoint
import com.rpmdelivery.courier.work.MapStatus
import com.rpmdelivery.courier.work.RouteMap
import com.rpmdelivery.courier.work.RouteMaps
import com.rpmdelivery.courier.work.Stop
import com.rpmdelivery.courier.work.mapPoints
import kotlin.math.abs
import kotlin.math.roundToInt

// Over the streets the pins keep the same colors in light and dark, always with a ring around them.
private val PinInk = Color(0xFF131A16)
private val PinWarning = Color(0xFF854400)

/** The map's image is dark or light like the screen around it. */
@Composable
internal fun darkMap(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.5f

/** Asks for the image of this space and follows it. Null while the space has no size yet. */
@Composable
internal fun rememberRouteMap(maps: RouteMaps, route: CourierRoute, width: Int, height: Int): MapStatus? {
    val dark = darkMap()
    val all by maps.status.collectAsState()
    val points = remember(route) { route.mapPoints() }
    LaunchedEffect(route.routeId, points, dark, width, height) {
        if (width > 0 && height > 0) maps.load(route, dark, width, height)
    }
    return all[maps.name(route.routeId, dark)]
}

/** Null when the phone cannot open the image: the screen goes on as if there was none. */
internal fun decodeMap(image: ByteArray): ImageBitmap? =
    runCatching { BitmapFactory.decodeByteArray(image, 0, image.size)?.asImageBitmap() }.getOrNull()

/** An image already open, ready to be drawn. */
internal class Streets(val map: RouteMap, val picture: ImageBitmap)

/** The streets as one still image with the store and the numbered stops over it: nothing here moves or reads the GPS. */
@Composable
internal fun StillMap(streets: Streets, route: CourierRoute, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.clipToBounds(), contentAlignment = Alignment.Center) {
        val map = streets.map
        val cover = map.scale(maxWidth.value, maxHeight.value)
        val density = LocalDensity.current.density
        Image(streets.picture, contentDescription = null, contentScale = ContentScale.FillBounds,
            modifier = Modifier.requiredSize((map.width * cover).dp, (map.height * cover).dp))
        val points = remember(route) { route.mapPoints() }
        // No tips here: whole pins side by side, always towards the middle, so none leaves the image.
        val places = remember(points, map, cover, density) {
            apart(points.map { map.frame.offset(it).let { at -> Offset(at.x, at.y) * (cover * density) } }, touching = 26 * density) {
                Offset(if (it.x > 0) -30 * density else 30 * density, 0f)
            }
        }
        points.forEachIndexed { i, (deliveryId) ->
            val place = Modifier.offset { places[i].rounded() }
            val index = route.stops.indexOfFirst { it.deliveryId == deliveryId }
            if (deliveryId == null) StorePin(route.status == "RETURNING", large = false, place.zIndex(1f))
            else if (index >= 0) {
                val stop = route.stops[index]
                val next = deliveryId == route.nextDeliveryId
                Box(place.zIndex(stop.level(next, picked = false))) {
                    StopNumber(index + 1, stop, next, if (next) 36.dp else if (stop.open) 28.dp else 24.dp, onMap = true)
                }
            }
        }
    }
}

/**
 * The store and the numbered stops over the large map, which moves under them: they follow [camera], keep their size
 * and end in a tip at the exact place. The fingers go through them to the map ([pinAt] answers its taps), so
 * a slide may start on a pin; who uses TalkBack finds each one as a button for [onPick].
 */
@Composable
internal fun LivePins(route: CourierRoute, camera: MapCamera, picked: String?, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    val density = LocalDensity.current.density
    val points = remember(route) { route.mapPoints() }
    val places by remember(points, camera, density) { derivedStateOf { livePlaces(points, camera.frame, density) } }
    Box(modifier.clipToBounds(), contentAlignment = Alignment.Center) {
        points.forEachIndexed { i, (deliveryId) ->
            val place = Modifier.offset { (places.getOrNull(i) ?: Offset.Zero).rounded() }
            val index = route.stops.indexOfFirst { it.deliveryId == deliveryId }
            if (deliveryId == null) StorePin(route.status == "RETURNING", large = true, place.zIndex(1f))
            else if (index >= 0) {
                val stop = route.stops[index]
                val next = deliveryId == route.nextDeliveryId
                // The whole box is the touch target, larger than the pin; its bottom is the place itself.
                Box(place.zIndex(stop.level(next, deliveryId == picked)).offset(y = (-PIN_HEIGHT / 2).dp).size(PIN_WIDTH.dp, PIN_HEIGHT.dp)
                    .semantics {
                        contentDescription = "Entrega ${index + 1}: ${stop.customerName}"; selected = deliveryId == picked; role = Role.Button
                        onClick { onPick(deliveryId); true }
                    }, contentAlignment = Alignment.BottomCenter) {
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

/** The stop whose pin is under a tap on the large map, the one in front when two overlap. Null: only streets. */
internal fun pinAt(route: CourierRoute, frame: MapFrame, tap: MapPoint, density: Float, picked: String?): String? {
    val points = route.mapPoints()
    val finger = frame.offset(tap).let { Offset(it.x, it.y) * density }
    return points.zip(livePlaces(points, frame, density)).filter { (point, at) ->
        point.deliveryId != null && abs(finger.x - at.x) <= PIN_WIDTH / 2 * density && finger.y <= at.y && finger.y >= at.y - PIN_HEIGHT * density
    }.maxByOrNull { (point) -> route.stops.find { it.deliveryId == point.deliveryId }?.level(point.deliveryId == route.nextDeliveryId, point.deliveryId == picked) ?: 0f }
        ?.first?.deliveryId
}

/** In pixels from the center of the map. */
private fun livePlaces(points: List<MapPoint>, frame: MapFrame, density: Float) =
    apart(points.map { frame.offset(it).let { at -> Offset(at.x, at.y) * density } }, touching = 14 * density) { Offset(0f, -40 * density) }
private const val PIN_WIDTH = 48
private const val PIN_HEIGHT = 60

private fun Offset.rounded() = IntOffset(x.roundToInt(), y.roundToInt())
/** Which pin is in front of which. */
private fun Stop.level(next: Boolean, picked: Boolean) = if (picked) 5f else if (next) 4f else if (open) 3f else 2f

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
