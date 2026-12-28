package com.rpmdelivery.courier.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

/**
 * Inside a dialog that takes the whole screen: the clock and the icons of the phone's bars follow the theme. The
 * dialog is a window of its own, which does not inherit them from the app's (they would stay white over the light theme).
 */
@Composable
internal fun DialogBars() {
    val light = MaterialTheme.colorScheme.background.luminance() > 0.5f
    val view = LocalView.current
    val window = (view.parent as? DialogWindowProvider)?.window ?: return
    SideEffect {
        WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }
}
