package com.rpmdelivery.courier.ui.theme

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.sp
import androidx.core.content.edit
import androidx.core.view.WindowCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * The app's own colors beyond Material's scheme. Accents ([green], [coral], [amber]) are for text and
 * icons on the surface or on their soft backgrounds; the fills ([greenFill], [coralFill]) carry white
 * text. In light they are nearly the same colors; in dark the accents light up and the fills stay deep:
 * a button is [coralFill] with white (see [filledButton]), never the accent.
 */
@Immutable
data class CourierPalette(
    val ink: Color,
    val coral: Color,
    val softCoral: Color,
    val coralFill: Color,
    val green: Color,
    val softGreen: Color,
    val greenFill: Color,
    val amber: Color,
    val softAmber: Color,
    /** The ring around the pin picked on the map: the only blue, so it is never taken for a stop's state. */
    val pick: Color,
    /** The earnings pill on the top line, with white text. */
    val pill: Color,
    /** Dims the screen under a sheet dropped from the top. */
    val scrim: Color,
)

internal val LightPalette = CourierPalette(
    ink = Color(0xFF18211C),
    coral = Color(0xFFBD401B), softCoral = Color(0xFFFFEBE3), coralFill = Color(0xFFBD401B),
    green = Color(0xFF096B36), softGreen = Color(0xFFE0F2E7), greenFill = Color(0xFF0B6E3A),
    amber = Color(0xFF854400), softAmber = Color(0xFFFFEFD0),
    pick = Color(0xFF1767C9),
    pill = Color(0xFF18211C), scrim = Color(0x8018211C),
)

internal val DarkPalette = CourierPalette(
    ink = Color(0xFFF5F7F5),
    coral = Color(0xFFFF7240), softCoral = Color(0xFF331A10), coralFill = Color(0xFFD14716),
    green = Color(0xFF34D17C), softGreen = Color(0xFF11291C), greenFill = Color(0xFF0C6B3A),
    amber = Color(0xFFFFB020), softAmber = Color(0xFF2C220D),
    pick = Color(0xFF4DA3FF),
    pill = Color(0xFF232826), scrim = Color(0x99000000),
)

private val LocalPalette = staticCompositionLocalOf { LightPalette }

val Ink: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.ink
val Coral: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.coral
val SoftCoral: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.softCoral
val CoralFill: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.coralFill
val Green: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.green
val SoftGreen: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.softGreen
val GreenFill: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.greenFill
val Amber: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.amber
val SoftAmber: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.softAmber
val Pick: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.pick
val PillColor: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.pill
val Scrim: Color @Composable @ReadOnlyComposable get() = LocalPalette.current.scrim

internal val LightColors = lightColorScheme(
    primary = LightPalette.coral,
    onPrimary = Color.White,
    primaryContainer = LightPalette.softCoral,
    onPrimaryContainer = LightPalette.ink,
    secondary = LightPalette.green,
    onSecondary = Color.White,
    secondaryContainer = LightPalette.softGreen,
    onSecondaryContainer = LightPalette.green,
    background = Color(0xFFF3F5F1),
    onBackground = LightPalette.ink,
    surface = Color.White,
    onSurface = LightPalette.ink,
    surfaceVariant = Color(0xFFE9EDE7),
    onSurfaceVariant = Color(0xFF55615A),
    surfaceTint = Color.White,
    surfaceContainerLow = Color.White,
    surfaceContainer = Color.White,
    surfaceContainerHigh = Color.White,
    surfaceContainerHighest = Color(0xFFE9EDE7),
    outline = Color(0xFF727E74),
    outlineVariant = Color(0xFFE0E5DD),
    error = Color(0xFFB3261E),
)

// Near black behind, neutral grays for what is raised over it, and the strong orange only where one acts.
// The accents light up on it; what is filled with orange or green ([coralFill], [greenFill]) carries white.
internal val DarkColors = darkColorScheme(
    primary = DarkPalette.coral,
    onPrimary = Color(0xFF2A0E04),
    primaryContainer = DarkPalette.softCoral,
    onPrimaryContainer = DarkPalette.ink,
    secondary = DarkPalette.green,
    onSecondary = Color(0xFF00391F),
    secondaryContainer = DarkPalette.softGreen,
    onSecondaryContainer = DarkPalette.green,
    background = Color(0xFF0A0C0B),
    onBackground = DarkPalette.ink,
    surface = Color(0xFF161A18),
    onSurface = DarkPalette.ink,
    surfaceVariant = Color(0xFF232826),
    onSurfaceVariant = Color(0xFFA6B0A9),
    surfaceTint = Color(0xFF161A18),
    surfaceBright = Color(0xFF353C37),
    surfaceDim = Color(0xFF0A0C0B),
    surfaceContainerLowest = Color(0xFF0A0C0B),
    surfaceContainerLow = Color(0xFF161A18),
    surfaceContainer = Color(0xFF161A18),
    surfaceContainerHigh = Color(0xFF1C211E),
    surfaceContainerHighest = Color(0xFF232826),
    inverseSurface = DarkPalette.ink,
    inverseOnSurface = Color(0xFF161A18),
    outline = Color(0xFF89958C),
    outlineVariant = Color(0xFF2A302D),
    error = Color(0xFFFF6F66),
    onError = Color(0xFF3B0805),
)

/** Every filled orange button: white on the deep orange, in light and dark. */
@Composable
fun filledButton(): ButtonColors = ButtonDefaults.buttonColors(containerColor = CoralFill, contentColor = Color.White,
    disabledContainerColor = MaterialTheme.colorScheme.surfaceVariant, disabledContentColor = MaterialTheme.colorScheme.onSurfaceVariant)

/** "Aparência": follow the phone, or always light, or always dark. */
enum class ThemeMode(val label: String) { Light("Claro"), Dark("Escuro"), System("Celular") }

/** The courier's choice, kept on this phone only. */
object ThemePreference {
    private const val PREFS = "courier_appearance"
    private const val KEY = "theme"
    private val mode = MutableStateFlow<ThemeMode?>(null)

    fun mode(context: Context): StateFlow<ThemeMode?> {
        if (mode.value == null) mode.value = read(context)
        return mode
    }

    fun set(context: Context, value: ThemeMode) {
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putString(KEY, value.name) }
        mode.value = value
    }

    private fun read(context: Context): ThemeMode {
        val saved = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        return ThemeMode.entries.firstOrNull { it.name == saved } ?: ThemeMode.System
    }

    /** Tests start from the phone's setting. */
    internal fun reset() { mode.value = null }
}

@Composable
fun CourierTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val chosen by ThemePreference.mode(context).collectAsState()
    val dark = when (chosen ?: ThemeMode.System) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    // The status and navigation bar icons follow the theme: dark icons on light, light icons on dark.
    val view = LocalView.current
    if (!LocalInspectionMode.current) SideEffect {
        view.context.activity()?.window?.let { window ->
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    // Fixed approved identity; no downloaded font, dynamic recoloring or animation.
    CompositionLocalProvider(LocalPalette provides if (dark) DarkPalette else LightPalette,
        LocalStage provides if (dark) NightStage else DayStage) {
        MaterialTheme(colorScheme = if (dark) DarkColors else LightColors, typography = Letters, content = content)
    }
}

/** The phone's own font as it was drawn: Material spreads the letters of small texts, which costs a line on narrow phones. */
private val Letters = Typography().run {
    fun TextStyle.close() = copy(letterSpacing = 0.sp)
    copy(titleMedium = titleMedium.close(), titleSmall = titleSmall.close(), bodyLarge = bodyLarge.close(), bodyMedium = bodyMedium.close(),
        bodySmall = bodySmall.close(), labelLarge = labelLarge.close(), labelMedium = labelMedium.close(), labelSmall = labelSmall.close())
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}
