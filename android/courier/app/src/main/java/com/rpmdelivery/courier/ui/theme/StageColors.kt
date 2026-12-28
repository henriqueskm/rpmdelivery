package com.rpmdelivery.courier.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** The street in front of the store, drawn on the waiting screen: by day in light, by night in dark. */
@Immutable
data class StageColors(
    /** Behind everything, also under the top line and the status bar. */
    val sky: Color,
    /** The sidewalk and, fainter, the houses behind. */
    val ground: Color,
    val houseWindow: Color,
    val wall: Color,
    val wallShade: Color,
    val shopWindow: Color,
    val door: Color,
    val awning: Color,
    val awningStripe: Color,
    val sign: Color,
    val signText: Color,
    /** What the lit window throws on the sidewalk; nothing by day. */
    val light: Color,
    /** How much the riders ahead, in gray, are lightened. */
    val othersBrightness: Float,
    /** A thin light line around the riders, so the dark motorcycle stands out at night. */
    val outline: Color,
)

internal val DayStage = StageColors(
    sky = Color(0xFFDFE8E0), ground = Color(0xFFC4D0C6), houseWindow = Color(0xFFEEF3EE),
    wall = Color(0xFFFBF7EE), wallShade = Color(0xFFE9E2D4), shopWindow = Color(0xFF9FC9CC), door = Color(0xFF6F9CA0),
    awning = Color.White, awningStripe = Color(0xFFD14716), sign = Color(0xFF2C3D34), signText = Color(0xFFFFE2B0),
    light = Color.Transparent, othersBrightness = 1.9f, outline = Color.Transparent,
)

internal val NightStage = StageColors(
    sky = Color(0xFF18201C), ground = Color(0xFF252E29), houseWindow = Color(0xFF8A7A55),
    wall = Color(0xFF46544C), wallShade = Color(0xFF38443D), shopWindow = Color(0xFFFFD58A), door = Color(0xFFFFE7B8),
    awning = Color(0xFFF3EFE6), awningStripe = Color(0xFFD14716), sign = Color(0xFF38443D), signText = Color(0xFFFFD58A),
    light = Color(0x47FFD58A), othersBrightness = 0.8f, outline = Color(0x8CFFFFFF),
)

internal val LocalStage = staticCompositionLocalOf { DayStage }

val Stage: StageColors @Composable @ReadOnlyComposable get() = LocalStage.current
