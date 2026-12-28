package com.rpmdelivery.courier.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import com.rpmdelivery.courier.work.RouteMap
import kotlin.math.max
import kotlin.math.pow

/**
 * How close the courier is looking at a still map: [zoom] times the whole route, moved by [pan] pixels. It only
 * stretches and slides the images already on the phone. [motion] false: it changes at once, without movement.
 */
@Stable
internal class MapLens(private val motion: Boolean) {
    var zoom by mutableFloatStateOf(1f)
        private set
    var pan by mutableStateOf(Offset.Zero)
        private set
    /** A finger is on the map: it may still move, even after a pause. */
    var held by mutableStateOf(false)
    /** Close enough to be looking at one place, not at the route. */
    val near by derivedStateOf { zoom >= NEAR }

    // The space and the image, in pixels, and how close the lens gets.
    private var width = 0f
    private var height = 0f
    private var imageWidth = 0f
    private var imageHeight = 0f
    private var closest = 1f

    /** The space was measured: where the image ends and how close the lens gets. */
    fun fit(width: Int, height: Int, map: RouteMap, cover: Float, density: Float) {
        this.width = width.toFloat(); this.height = height.toFloat()
        imageWidth = map.width * cover * density; imageHeight = map.height * cover * density
        closest = max(1f, 2f.pow((CLOSEST_ZOOM - map.frame.zoom).toFloat()) / cover)
    }

    /** Two fingers: [at] (from the center of the space) stays under them. */
    fun move(at: Offset, by: Offset, times: Float) {
        val next = (zoom * times).coerceIn(1f, closest)
        set(next, at - (at - pan) * (next / zoom) + by)
    }
    private fun set(zoom: Float, pan: Offset) {
        // Never past the edge of the image.
        val x = max(0f, (imageWidth * zoom - width) / 2); val y = max(0f, (imageHeight * zoom - height) / 2)
        this.zoom = zoom
        this.pan = Offset(pan.x.coerceIn(-x, x), pan.y.coerceIn(-y, y))
    }

    /** Brings a place (pixels from the center, with no zoom) to the middle, close enough to read its street. */
    suspend fun approach(place: Offset) = glide(place, if (near) zoom else max(1f, closest * LOOKING))
    /** Back to the whole route. */
    suspend fun whole() = glide(Offset.Zero, 1f)

    private suspend fun glide(place: Offset, to: Float) {
        val from = zoom
        val start = place * from + pan
        val step = { t: Float -> val z = from * (to / from).pow(t); set(z, start * (1 - t) - place * z) }
        if (motion) animate(0f, 1f, animationSpec = tween(GLIDE_MS, easing = FastOutSlowInEasing)) { t, _ -> step(t) } else step(1f)
    }

    private companion object {
        const val NEAR = 1.6f
        /** Mapbox's zoom of the closest look: the block and its houses. */
        const val CLOSEST_ZOOM = 17.75
        /** The first look at a stop leaves some room to zoom in further. */
        const val LOOKING = 0.55f
        const val GLIDE_MS = 420
    }
}
