package com.rpmdelivery.courier

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.Window
import android.view.WindowManager
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.window.DialogWindowProvider
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import java.io.File

fun captureEvidence(compose: ComposeContentTestRule, name: String) {
    // Compose 1.10 captureToImage waits for a real RenderThread frame callback,
    // unavailable in Robolectric. Use its supported PixelCopy window renderer.
    // https://github.com/robolectric/robolectric/issues/8071
    val dialogs = compose.onAllNodes(isDialog()).fetchSemanticsNodes().mapNotNull { dialogWindow((it.root as? ViewRootForTest)?.view) }
    val bitmap = compose.runOnIdle {
        val window = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).single().window
        val image = copy(window)
        // A Compose Dialog is a window of its own: draw it (and its dim) over the screen, as the phone shows it.
        if (dialogs.isNotEmpty()) {
            val canvas = Canvas(image)
            dialogs.forEach { dialog ->
                val attributes = dialog.attributes
                if (attributes.flags and WindowManager.LayoutParams.FLAG_DIM_BEHIND != 0) {
                    canvas.drawColor(Color.argb((attributes.dimAmount * 255).toInt(), 0, 0, 0))
                }
                val at = IntArray(2).also { dialog.decorView.getLocationOnScreen(it) }
                canvas.drawBitmap(copy(dialog), at[0].toFloat(), at[1].toFloat(), null)
            }
        }
        image
    }
    val destination = File("build/outputs/demo-screenshots/$name.png")
    checkNotNull(destination.parentFile).mkdirs()
    destination.outputStream().use {
        check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
    }
}

private fun copy(window: Window): Bitmap {
    val view = window.decorView
    val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    var copied = false
    PixelCopy.request(window, image, { check(it == PixelCopy.SUCCESS); copied = true }, Handler(Looper.getMainLooper()))
    check(copied) { "Robolectric PixelCopy did not complete" }
    return image
}

/** The dialog's window: the Compose view inside a Dialog sits in a layout that provides it. */
private fun dialogWindow(view: View?): Window? {
    var current: Any? = view
    while (current != null) {
        if (current is DialogWindowProvider) return current.window
        current = (current as? View)?.parent
    }
    return null
}
