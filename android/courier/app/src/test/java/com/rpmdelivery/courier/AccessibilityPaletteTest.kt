package com.rpmdelivery.courier

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import com.rpmdelivery.courier.ui.theme.CourierPalette
import com.rpmdelivery.courier.ui.theme.DarkColors
import com.rpmdelivery.courier.ui.theme.DarkPalette
import com.rpmdelivery.courier.ui.theme.DayStage
import com.rpmdelivery.courier.ui.theme.LightColors
import com.rpmdelivery.courier.ui.theme.LightPalette
import com.rpmdelivery.courier.ui.theme.NightStage
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityPaletteTest {
    private fun luminance(color: Color): Double {
        fun linear(channel: Float): Double = if (channel <= 0.04045) channel / 12.92 else ((channel + 0.055) / 1.055).pow(2.4)
        return 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue)
    }
    private fun contrast(foreground: Color, background: Color): Double {
        val a = luminance(foreground)
        val b = luminance(background)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /** Every text color the screens put on each background, light and dark. */
    private fun pairs(p: CourierPalette, s: ColorScheme) = listOf(
        "text on surface" to (p.ink to s.surface),
        "text on background" to (p.ink to s.background),
        "secondary text on surface" to (s.onSurfaceVariant to s.surface),
        "secondary text on background" to (s.onSurfaceVariant to s.background),
        "text on surfaceVariant" to (s.onSurface to s.surfaceVariant),
        "links and text buttons" to (s.primary to s.surface),
        "text on primary" to (s.onPrimary to s.primary),
        "secondary text on surfaceVariant" to (s.onSurfaceVariant to s.surfaceVariant),
        "chosen part of a selector" to (s.background to s.onSurface),
        "white on coral fill" to (Color.White to p.coralFill),
        "white on green fill" to (Color.White to p.greenFill),
        "white on the earnings pill" to (Color.White to p.pill),
        "green on soft green" to (p.green to p.softGreen),
        "coral on soft coral" to (p.coral to p.softCoral),
        "amber on soft amber" to (p.amber to p.softAmber),
        "text on soft amber" to (p.ink to p.softAmber),
        "secondary text on soft amber" to (s.onSurfaceVariant to p.softAmber),
        "amber on surface" to (p.amber to s.surface),
        "text on soft green" to (p.ink to p.softGreen),
        "text on soft coral" to (p.ink to p.softCoral),
        "green on surface" to (p.green to s.surface),
        "coral on surface" to (p.coral to s.surface),
        "error on surface" to (s.error to s.surface),
    )

    @Test fun lightAndDarkPalettesMeetNormalTextContrast() {
        for ((theme, palette, scheme) in listOf(Triple("light", LightPalette, LightColors), Triple("dark", DarkPalette, DarkColors))) {
            for ((name, colors) in pairs(palette, scheme)) {
                val value = contrast(colors.first, colors.second)
                assertTrue("$theme: $name must be >= 4.5, got $value", value >= 4.5)
            }
        }
    }

    @Test fun theWaitingScreenKeepsItsWordsReadableByDayAndByNight() {
        for ((theme, stage, palette) in listOf(Triple("light", DayStage, LightPalette), Triple("dark", NightStage, DarkPalette))) {
            val words = listOf("place in line" to (palette.ink to stage.sky),
                "waiting time" to (palette.ink.copy(alpha = 0.8f).compositeOver(stage.sky) to stage.sky),
                "store sign" to (stage.signText to stage.sign))
            for ((name, colors) in words) {
                val value = contrast(colors.first, colors.second)
                assertTrue("$theme: $name must be >= 4.5, got $value", value >= 4.5)
            }
        }
    }
}
