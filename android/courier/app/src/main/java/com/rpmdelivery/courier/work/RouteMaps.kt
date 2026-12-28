package com.rpmdelivery.courier.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sinh
import kotlin.math.tan

/** The strip over the route's card, or the map opened in full screen. */
enum class MapKind { Strip, Full }

/** Where the server cut the still map: the center of the image and its zoom. */
data class MapFrame(val longitude: Double, val latitude: Double, val zoom: Double) {
    /** How far a place is from the center of the image, in the image's own size (right and down are positive). */
    fun offset(point: MapPoint): MapOffset {
        val world = 512 * 2.0.pow(zoom)
        return MapOffset(((x(point.longitude) - x(longitude)) * world).toFloat(), ((y(point.latitude) - y(latitude)) * world).toFloat())
    }

    /** The place at [x], [y] of the image, counted as in [offset]. */
    fun place(x: Float, y: Float): MapPoint {
        val world = 512 * 2.0.pow(zoom)
        return MapPoint(null, (x(longitude) + x / world) * 360 - 180, atan(sinh(PI * (1 - 2 * (y(latitude) + y / world)))) * 180 / PI)
    }

    companion object {
        // Web Mercator over a world of size 1, as Mapbox draws it.
        private fun x(longitude: Double) = (longitude + 180) / 360
        private fun y(latitude: Double) = 0.5 - ln(tan(PI / 4 + latitude * PI / 360)) / (2 * PI)

        /** The server's "longitude,latitude,zoom". */
        fun parse(value: String?): MapFrame? = value?.split(",")?.mapNotNull { it.trim().toDoubleOrNull() }
            ?.takeIf { it.size == 3 }?.let { (longitude, latitude, zoom) -> MapFrame(longitude, latitude, zoom) }
    }
}
data class MapOffset(val x: Float, val y: Float)

/** A pin of the map: a stop, or the store when [deliveryId] is null. */
data class MapPoint(val deliveryId: String?, val longitude: Double, val latitude: Double)

/** The store and the stops that have a place on the map; what the store cancelled is not drawn. */
fun CourierRoute.mapPoints(): List<MapPoint> {
    fun point(id: String?, longitude: Double?, latitude: Double?) =
        if (longitude != null && latitude != null) MapPoint(id, longitude, latitude) else null
    return listOfNotNull(point(null, store.longitude, store.latitude)) +
        stops.filter { it.status != "CANCELLED" }.mapNotNull { point(it.deliveryId, it.longitude, it.latitude) }
}

/** What the large map shows after the courier zoomed and slid it: its middle, Mapbox's zoom, and the space in dp. */
data class MapLook(val frame: MapFrame, val width: Float, val height: Float)

/** An image of the streets, [width] by [height] dp (drawn at twice that). The pins are not in it: the app draws them. */
class RouteMap(val width: Int, val height: Int, val frame: MapFrame, val image: ByteArray) {
    /** The image covers the whole space; what is left over is cut evenly around the center. */
    fun scale(width: Float, height: Float): Float = max(width / this.width, height / this.height)

    /** Every pin still falls well inside this space, and the image is not stretched until it blurs. */
    fun shows(points: List<MapPoint>, width: Int, height: Int): Boolean {
        val scale = scale(width.toFloat(), height.toFloat())
        return scale <= MAX_STRETCH && points.all {
            val at = frame.offset(it)
            abs(at.x * scale) <= width / 2f - PIN_ROOM && abs(at.y * scale) <= height / 2f - PIN_ROOM
        }
    }

    /** This image fills the [look] at about its own size: neither blurred, nor with the names too small to read. */
    fun sharpAt(look: MapLook): Boolean {
        val levels = look.frame.zoom - frame.zoom
        if (abs(levels) > SHARP_LEVELS) return false
        val scale = 2.0.pow(levels).toFloat()
        val at = frame.offset(MapPoint(null, look.frame.longitude, look.frame.latitude))
        return (abs(at.x) - width / 2f) * scale + look.width / 2 <= 1f && (abs(at.y) - height / 2f) * scale + look.height / 2 <= 1f
    }

    /** One line with the size and the frame, then the image as it came. */
    fun encode(): ByteArray = ByteArrayOutputStream().apply {
        write("$width,$height,${frame.longitude},${frame.latitude},${frame.zoom}\n".toByteArray())
        write(image)
    }.toByteArray()

    companion object {
        private const val MAX_STRETCH = 1.3f
        private const val PIN_ROOM = 18
        private const val SHARP_LEVELS = 0.5

        fun decode(bytes: ByteArray): RouteMap? {
            val line = bytes.indexOf('\n'.code.toByte())
            if (line !in 1..200) return null
            val parts = String(bytes, 0, line).split(",", limit = 3)
            val width = parts.getOrNull(0)?.toIntOrNull()?.takeIf { it > 0 } ?: return null
            val height = parts.getOrNull(1)?.toIntOrNull()?.takeIf { it > 0 } ?: return null
            val frame = MapFrame.parse(parts.getOrNull(2)) ?: return null
            return RouteMap(width, height, frame, bytes.copyOfRange(line + 1, bytes.size))
        }
    }
}

/** What the screen shows in the map's place. */
sealed interface MapStatus {
    data object Loading : MapStatus
    /** No image (no signal, or the server could not): the route goes on without the map. */
    data object Missing : MapStatus
    class Ready(val map: RouteMap) : MapStatus
}

/** Where the images wait between one look and the next: on this phone only. */
interface MapFiles {
    suspend fun read(name: String): ByteArray?
    suspend fun write(name: String, bytes: ByteArray)
    /** Deletes every image, except the ones whose name starts with [prefix]. */
    suspend fun keepOnly(prefix: String?)
}

class MemoryMapFiles : MapFiles {
    val saved = mutableMapOf<String, ByteArray>()
    override suspend fun read(name: String) = saved[name]
    override suspend fun write(name: String, bytes: ByteArray) { saved[name] = bytes }
    override suspend fun keepOnly(prefix: String?) { saved.keys.removeAll { prefix == null || !it.startsWith(prefix) } }
}

/** In the app's cache folder: never in a backup, and Android may clear it when the phone is full. */
class DiskMapFiles(private val folder: File) : MapFiles {
    override suspend fun read(name: String): ByteArray? = quietly { File(folder, name).takeIf { it.isFile }?.readBytes() }
    override suspend fun write(name: String, bytes: ByteArray) { quietly { folder.mkdirs(); File(folder, name).writeBytes(bytes) } }
    override suspend fun keepOnly(prefix: String?) {
        quietly { folder.listFiles()?.forEach { if (prefix == null || !it.name.startsWith(prefix)) it.delete() } }
    }
    /** A full or broken storage only costs asking for the image again. */
    private suspend fun <T> quietly(block: () -> T?): T? = withContext(Dispatchers.IO) { try { block() } catch (_: IOException) { null } }
}

/**
 * The route's still maps. Each image is asked for once and kept on the phone until the route ends: a delivery
 * done, a new order of the stops or the app opened again only move the pins over the same image. A new image
 * is asked for only when a stop falls outside the one in hand, the phone changes theme or the space changes a lot.
 * Zoomed in, where that image would blur, [look] brings a sharp one of what is on the screen.
 */
class RouteMaps(private val repository: CourierWorkRepository, private val files: MapFiles = MemoryMapFiles()) {
    private val mutable = MutableStateFlow<Map<String, MapStatus>>(emptyMap())
    /** By [name]. Nothing yet: the screen has just asked. */
    val status = mutable.asStateFlow()
    /** How many times each image was asked for in vain, so a phone with no signal does not keep asking. */
    private val tries = mutableMapOf<String, Int>()
    /** Images that came for exactly these points: used as they are, never asked for again. */
    private val answered = mutableSetOf<String>()
    private val mutableSharper = MutableStateFlow<Map<String, List<RouteMap>>>(emptyMap())
    /** By [sharperName], the images of the places looked at up close. In the memory only: they cost little to ask for again. */
    val sharper = mutableSharper.asStateFlow()
    /** How many of them this route has asked for. */
    private var looks = 0
    private var kept: String? = null
    private var cleaned = false

    fun name(routeId: String, kind: MapKind, dark: Boolean) =
        prefix(routeId) + "${kind.name.lowercase()}_${if (dark) "dark" else "light"}"
    fun sharperName(routeId: String, dark: Boolean) = prefix(routeId) + "near_${if (dark) "dark" else "light"}"
    /** Safe as the start of a file's name. */
    private fun prefix(routeId: String) = routeId.filter { it.isLetterOrDigit() || it == '-' } + "_"

    /** Brings the image for this space, from the phone or from the server. Cancelled when the screen goes away. */
    suspend fun load(route: CourierRoute, kind: MapKind, dark: Boolean, width: Int, height: Int) {
        val name = name(route.routeId, kind, dark)
        val points = route.mapPoints()
        if (points.none { it.deliveryId != null }) return show(name, MapStatus.Missing)
        val question = "$name $width $height ${points.joinToString { "${it.longitude} ${it.latitude}" }}"
        val inHand = (mutable.value[name] as? MapStatus.Ready)?.map ?: files.read(name)?.let(RouteMap::decode)
        if (inHand != null && (question in answered || inHand.shows(points, width, height))) return show(name, MapStatus.Ready(inHand))
        if (question !in tries) show(name, MapStatus.Loading)
        while ((tries[question] ?: 0) < MAX_TRIES) {
            val failed = tries[question] ?: 0
            if (failed > 0) delay(RETRY_MS * failed)
            val map = try { repository.routeMap(route.routeId, width, height, dark) }
                catch (error: CancellationException) { throw error }
                catch (_: Exception) { null }
            if (map != null) {
                answered += question
                show(name, MapStatus.Ready(map))
                files.write(name, map.encode())
                return
            }
            tries[question] = failed + 1
            show(name, MapStatus.Missing)
        }
    }

    /**
     * The streets the courier is looking at, unless an image in hand already shows them sharp. Cancelled when the
     * map moves again: that only stops the retries, and an image already on its way is still kept.
     */
    suspend fun look(route: CourierRoute, dark: Boolean, look: MapLook) {
        val near = sharperName(route.routeId, dark)
        val whole = (mutable.value[name(route.routeId, MapKind.Full, dark)] as? MapStatus.Ready)?.map
        if (whole?.sharpAt(look) == true || mutableSharper.value[near].orEmpty().any { it.sharpAt(look) }) return
        // On a space larger than the largest image, the same streets a little stretched.
        val stretch = max(1f, max(look.width / MAX_WIDTH, look.height / MAX_HEIGHT))
        val width = (look.width * AROUND / stretch).roundToInt().coerceAtMost(MAX_WIDTH)
        val height = (look.height * AROUND / stretch).roundToInt().coerceAtMost(MAX_HEIGHT)
        repeat(MAX_TRIES) { failed ->
            if (failed > 0) delay(LOOK_RETRY_MS * failed)
            if (looks >= MAX_LOOKS) return
            looks++
            val came = withContext(NonCancellable) {
                val map = try { repository.routeMap(route.routeId, width, height, dark, look.frame.copy(zoom = look.frame.zoom - log2(stretch))) }
                    catch (_: Exception) { null }
                // The route may have ended while it came: then nothing of it stays.
                if (map != null && (!cleaned || kept == route.routeId)) mutableSharper.update { it + (near to it[near].orEmpty() + map) }
                map != null
            }
            if (came) return
            looks--
        }
    }

    private fun show(name: String, status: MapStatus) = mutable.update { it + (name to status) }

    /** The images of any other route go, from the memory and from the phone. Null: all of them. */
    suspend fun keepOnly(routeId: String?) {
        if (cleaned && kept == routeId) return
        cleaned = true
        kept = routeId
        val prefix = routeId?.let(::prefix)
        mutable.update { all -> all.filterKeys { prefix != null && it.startsWith(prefix) } }
        mutableSharper.update { all -> all.filterKeys { prefix != null && it.startsWith(prefix) } }
        looks = 0
        tries.clear()
        answered.clear()
        files.keepOnly(prefix)
    }

    private companion object {
        const val MAX_TRIES = 3
        const val RETRY_MS = 60_000L
        /** Each one is paid for: past this many, the route goes on with the images it has. */
        const val MAX_LOOKS = 40
        const val LOOK_RETRY_MS = 5_000L
        /** More than what is on the screen, so a short slide needs no other image. */
        const val AROUND = 1.4f
        /** The largest the server draws. */
        const val MAX_WIDTH = 640
        const val MAX_HEIGHT = 1100
    }
}
