package com.rpmdelivery.courier.ui.theme

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.isSystemInDarkTheme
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
import androidx.core.content.edit
import androidx.core.view.WindowCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * The app's own colors beyond Material's scheme. Accents ([green], [coral], [amber]) are for text and
 * icons on the surface or on their soft backgrounds; the fills ([greenFill], [coralFill]) carry white
 * text. In light they are the same colors; in dark the accents get lighter and the fills stay deep.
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
    /** The earnings pill on the top line, with white text. */
    val pill: Color,
    /** Dims the screen under a sheet dropped from the top. */
    val scrim: Color,
)

internal val LightPalette = CourierPalette(
    ink = Color(0xFF202C25),
    coral = Color(0xFFBD401B), softCoral = Color(0xFFFFEEE7), coralFill = Color(0xFFBD401B),
    green = Color(0xFF096B36), softGreen = Color(0xFFE5F3EB), greenFill = Color(0xFF096B36),
    amber = Color(0xFF8A4600), softAmber = Color(0xFFFFF0D9),
    pill = Color(0xFF202C25), scrim = Color(0x52202C25),
)

internal val DarkPalette = CourierPalette(
    ink = Color(0xFFE7ECE8),
    coral = Color(0xFFFF9C7A), softCoral = Color(0xFF3C241C), coralFill = Color(0xFFB83D18),
    green = Color(0xFF7DD3A0), softGreen = Color(0xFF1B3426), greenFill = Color(0xFF17703F),
    amber = Color(0xFFFFC27A), softAmber = Color(0xFF3A2A14),
    pill = Color(0xFF34423A), scrim = Color(0x99000000),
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
    background = Color(0xFFF8F8F4),
    onBackground = LightPalette.ink,
    surface = Color.White,
    onSurface = LightPalette.ink,
    surfaceVariant = Color(0xFFF3F5F1),
    onSurfaceVariant = Color(0xFF58645C),
    outline = Color(0xFF727E74),
    outlineVariant = Color(0xFFDCE1D9),
    error = Color(0xFFAA251B),
)

// Neutral greens like the light theme, never Material's default purple-gray in the containers.
internal val DarkColors = darkColorScheme(
    primary = DarkPalette.coral,
    onPrimary = Color(0xFF4A1405),
    primaryContainer = DarkPalette.softCoral,
    onPrimaryContainer = Color(0xFFFFDBCF),
    secondary = DarkPalette.green,
    onSecondary = Color(0xFF00391F),
    secondaryContainer = DarkPalette.softGreen,
    onSecondaryContainer = DarkPalette.green,
    background = Color(0xFF111613),
    onBackground = DarkPalette.ink,
    surface = Color(0xFF1A201C),
    onSurface = DarkPalette.ink,
    surfaceVariant = Color(0xFF252C27),
    onSurfaceVariant = Color(0xFFB9C4BC),
    surfaceTint = Color(0xFF1A201C),
    surfaceBright = Color(0xFF353C37),
    surfaceDim = Color(0xFF111613),
    surfaceContainerLowest = Color(0xFF0C110E),
    surfaceContainerLow = Color(0xFF1A201C),
    surfaceContainer = Color(0xFF1E2420),
    surfaceContainerHigh = Color(0xFF252C27),
    surfaceContainerHighest = Color(0xFF2F3631),
    inverseSurface = DarkPalette.ink,
    inverseOnSurface = Color(0xFF1A201C),
    outline = Color(0xFF89958C),
    outlineVariant = Color(0xFF39433C),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
)

/** "Aparência": follow the phone, or always light, or always dark. */
enum class ThemeMode(val label: String) { System("Sistema"), Light("Claro"), Dark("Escuro") }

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
    CompositionLocalProvider(LocalPalette provides if (dark) DarkPalette else LightPalette) {
        MaterialTheme(colorScheme = if (dark) DarkColors else LightColors, typography = Typography(), content = content)
    }
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}
