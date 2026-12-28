package com.rpmdelivery.courier.ui.components

import android.annotation.SuppressLint
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.startup.AppInitializer
import com.mapbox.common.MapboxOptions
import com.mapbox.common.TelemetryUtils
import com.mapbox.geojson.Point
import com.mapbox.maps.CameraBoundsOptions
import com.mapbox.maps.CameraOptions
import com.mapbox.maps.CameraState
import com.mapbox.maps.MapLoadingErrorType
import com.mapbox.maps.extension.compose.DisposableMapEffect
import com.mapbox.maps.extension.compose.MapboxMap
import com.mapbox.maps.extension.compose.animation.viewport.rememberMapViewportState
import com.mapbox.maps.extension.compose.rememberMapState
import com.mapbox.maps.extension.compose.style.MapStyle
import com.mapbox.maps.loader.MapboxMapsInitializer
import com.mapbox.maps.plugin.animation.MapAnimationOptions
import com.mapbox.maps.plugin.gestures.generated.GesturesSettings
import com.rpmdelivery.courier.ui.screens.rememberMotion
import com.rpmdelivery.courier.work.LiveMapAccess
import com.rpmdelivery.courier.work.MapFrame
import com.rpmdelivery.courier.work.MapPoint

/**
 * Mapbox's own map: it exists only while the large map is on the screen, draws only when something moves and never
 * asks where the phone is. North stays up and nothing tilts, so the pins over it need only its center and zoom.
 */
internal object MapboxStreets : LiveStreets {
    @Composable
    override fun Draw(access: LiveMapAccess, dark: Boolean, camera: MapCamera, onTap: (MapPoint) -> Unit, onStreets: (Boolean) -> Unit, modifier: Modifier) {
        val streets by rememberUpdatedState(onStreets)
        val context = LocalContext.current.applicationContext
        // Before the first map: without a token Mapbox stops the app.
        val ready = remember(access) { runCatching { wake(context, access.token) }.isSuccess }
        if (!ready) return LaunchedEffect(access) { streets(false) }
        val tapped by rememberUpdatedState(onTap)
        val motion = rememberMotion()
        val viewport = rememberMapViewportState { setCameraOptions(camera.frame.options()) }
        val map = rememberMapState {
            gesturesState.gesturesSettings = GesturesSettings { rotateEnabled = false; pitchEnabled = false }
        }
        // Mapbox's logo and credits stay as it draws them: its terms ask for both.
        MapboxMap(modifier, mapViewportState = viewport, mapState = map,
            onMapClickListener = { at -> tapped(MapPoint(null, at.longitude(), at.latitude())); true },
            compass = { }, scaleBar = { }, style = { MapStyle(style = access.style(dark)) }) {
            DisposableMapEffect(camera) { view ->
                view.mapboxMap.setBounds(CameraBoundsOptions.Builder().minZoom(FARTHEST).maxZoom(CLOSEST).build())
                camera.frame = view.mapboxMap.cameraState.frame()
                val listening = listOf(
                    view.mapboxMap.subscribeCameraChanged { camera.frame = it.cameraState.frame() },
                    view.mapboxMap.subscribeStyleLoaded { streets(true) },
                    // Without its style there are no streets at all; a tile that did not come leaves the others.
                    view.mapboxMap.subscribeMapLoadingError { if (it.type == MapLoadingErrorType.STYLE) streets(false) })
                onDispose { listening.forEach { it.cancel() } }
            }
        }
        LaunchedEffect(viewport, camera) {
            camera.moves.collect { to ->
                if (motion) viewport.easeTo(to.options(), MapAnimationOptions.mapAnimationOptions { duration(GLIDE_MS) })
                else viewport.setCameraOptions(to.options())
            }
        }
    }

    /**
     * Mapbox would start with the app, every time; the manifest takes that away, so it starts here, with the first
     * large map. It sends its maker nothing about how the app is used, nor where the phone is.
     */
    @SuppressLint("RestrictedApi") // The Compose map gives no other way to turn its telemetry off.
    private fun wake(context: Context, token: String) {
        AppInitializer.getInstance(context).initializeComponent(MapboxMapsInitializer::class.java)
        MapboxOptions.accessToken = token
        TelemetryUtils.setEventsCollectionState(false, null)
    }

    private fun MapFrame.options(): CameraOptions =
        CameraOptions.Builder().center(Point.fromLngLat(longitude, latitude)).zoom(zoom).bearing(0.0).pitch(0.0).build()
    private fun CameraState.frame() = MapFrame(center.longitude(), center.latitude(), zoom)

    /** The whole region, and a few houses. */
    private const val FARTHEST = 7.0
    private const val CLOSEST = 19.0
    private const val GLIDE_MS = 420L
}
