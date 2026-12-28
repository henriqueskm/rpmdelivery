package com.rpmdelivery.courier.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import com.rpmdelivery.courier.work.LiveMapAccess
import com.rpmdelivery.courier.work.MapFrame
import com.rpmdelivery.courier.work.MapPoint
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.receiveAsFlow

/** Where the large map is looking: the map says it at every movement, and the pins and buttons follow. */
@Stable
internal class MapCamera(start: MapFrame) {
    var frame by mutableStateOf(start)
    private val asked = Channel<MapFrame>(Channel.CONFLATED)
    /** For the map: where the buttons and the cards ask it to go. */
    val moves = asked.receiveAsFlow()
    fun goTo(place: MapFrame) { asked.trySend(place) }
}

/**
 * The streets of the large map. [onTap]: a place touched. [onStreets]: true when they are on the screen, false when they
 * could not come (the map keeps trying by itself).
 */
internal interface LiveStreets {
    @Composable fun Draw(access: LiveMapAccess, dark: Boolean, camera: MapCamera, onTap: (MapPoint) -> Unit, onStreets: (Boolean) -> Unit, modifier: Modifier)
}

/** Mapbox on the phone. The tests put another one in its place: Mapbox draws only on a real screen. */
internal val LocalLiveStreets = staticCompositionLocalOf<LiveStreets> { MapboxStreets }
