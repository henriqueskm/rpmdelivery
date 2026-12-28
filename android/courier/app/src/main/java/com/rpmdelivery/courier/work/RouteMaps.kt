package com.rpmdelivery.courier.work

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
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
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sinh
import kotlin.math.tan

/** What a map shows: its center and Mapbox's zoom. For the still one, where the server cut the image. */
data class MapFrame(val longitude: Double, val latitude: Double, val zoom: Double) {
    /** How far a place is from the center of the image, in the image's own size (right and down are positive). */
    fun offset(point: MapPoint): MapOffset {
        val world = 512 * 2.0.pow(zoom)
        return MapOffset(((x(point.longitude) - x(longitude)) * world).toFloat(), ((y(point.latitude) - y(latitude)) * world).toFloat())
    }

    companion object {
        /** Streets and their names, never a single block. */
        private const val MAX_ZOOM = 16.0
        // The large map's room for the pins at the borders, in dp: the buttons sit over its top.
        private const val TOP = 116
        private const val SIDE = 44
        private const val BOTTOM = 40

        /** The closest large map with every point inside. The server cuts the images the same way (_shared/route-map.ts). */
        fun around(points: List<MapPoint>, width: Float, height: Float): MapFrame {
            val xs = points.map { x(it.longitude) }; val ys = points.map { y(it.latitude) }
            val across = max(xs.max() - xs.min(), 1e-12); val down = max(ys.max() - ys.min(), 1e-12)
            val fit = min(max(width - 2 * SIDE, 1f) / across, max(height - TOP - BOTTOM, 1f) / down)
            val zoom = log2(fit / 512).coerceIn(0.0, MAX_ZOOM)
            val middle = (ys.min() + ys.max()) / 2 + (BOTTOM - TOP) / 2 / (512 * 2.0.pow(zoom))
            return MapFrame((xs.min() + xs.max()) / 2 * 360 - 180, atan(sinh(PI * (1 - 2 * middle))) * 180 / PI, zoom)
        }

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

    /** One line with the size and the frame, then the image as it came. */
    fun encode(): ByteArray = ByteArrayOutputStream().apply {
        write("$width,$height,${frame.longitude},${frame.latitude},${frame.zoom}\n".toByteArray())
        write(image)
    }.toByteArray()

    companion object {
        private const val MAX_STRETCH = 1.3f
        private const val PIN_ROOM = 18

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

/** What the phone needs to draw the streets by itself: Mapbox's public token and the two styles. In the memory only. */
class LiveMapAccess(val token: String, private val dark: String, private val light: String) {
    fun style(dark: Boolean) = if (dark) this.dark else light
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
 * The large map is not one of these images: the phone draws it, with what [access] brings.
 */
class RouteMaps(private val repository: CourierWorkRepository, private val files: MapFiles = MemoryMapFiles()) {
    private val mutable = MutableStateFlow<Map<String, MapStatus>>(emptyMap())
    /** By [name]. Nothing yet: the screen has just asked. */
    val status = mutable.asStateFlow()
    /** How many times each image was asked for in vain, so a phone with no signal does not keep asking. */
    private val tries = mutableMapOf<String, Int>()
    /** Images that came for exactly these points: used as they are, never asked for again. */
    private val answered = mutableSetOf<String>()
    private var access: LiveMapAccess? = null
    private var kept: String? = null
    private var cleaned = false

    fun name(routeId: String, dark: Boolean) = prefix(routeId) + "strip_${if (dark) "dark" else "light"}"
    /** Safe as the start of a file's name. */
    private fun prefix(routeId: String) = routeId.filter { it.isLetterOrDigit() || it == '-' } + "_"

    /** Brings the image for this space, from the phone or from the server. Cancelled when the screen goes away. */
    suspend fun load(route: CourierRoute, dark: Boolean, width: Int, height: Int) {
        val name = name(route.routeId, dark)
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
     * Asked for when the large map opens, once per route. With no signal it asks again, farther apart, for as long
     * as the map is open: leaving the screen cancels it. [onFailed]: a try was in vain.
     */
    suspend fun access(routeId: String, onFailed: () -> Unit = {}): LiveMapAccess {
        var failed = 0
        while (true) {
            access?.let { return it }
            access = try { repository.liveMap(routeId) }
                catch (error: CancellationException) { throw error }
                catch (_: Exception) { null }
            if (access == null) { onFailed(); failed++; delay(ACCESS_RETRY_MS * min(failed, MAX_ACCESS_WAIT)) }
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
        access = null
        tries.clear()
        answered.clear()
        files.keepOnly(prefix)
    }

    private companion object {
        const val MAX_TRIES = 3
        const val RETRY_MS = 60_000L
        const val ACCESS_RETRY_MS = 5_000L
        const val MAX_ACCESS_WAIT = 6
    }
}
