package com.rpmdelivery.courier.shift

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.provider.Settings
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.ImageView
import android.widget.TextView
import com.rpmdelivery.courier.R
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * A small round button over other apps (the maps app, mostly) while a route is in progress and the
 * courier is outside RpmDelivery. One tap brings the app back; it can be dragged out of the way, or
 * dropped on the ✕ that shows at the bottom while dragging: then it stays away until the route ends.
 * Shown only with Android's "sobrepor outros apps" permission, which the courier turns on in
 * Avisos e permissões. Main thread only. It carries no customer data.
 */
// The views live over other apps, outside any Activity: they are built from the application
// context only (never a screen's) and dropped as soon as they hide, so nothing can leak through them.
@SuppressLint("StaticFieldLeak")
object RouteBubble {
    private var routeActive = false
    private var appVisible = true
    /** Dropped on the ✕: away for the rest of this route. */
    private var dismissed = false
    @SuppressLint("StaticFieldLeak")
    private var view: View? = null
    @SuppressLint("StaticFieldLeak")
    private var target: View? = null

    /** The route is ON_ROUTE or RETURNING. Once it ends, the next route brings the bubble back. */
    fun setRoute(context: Context, active: Boolean) {
        if (!active) dismissed = false
        routeActive = active
        update(context)
    }
    /** RpmDelivery is on screen: the bubble would only cover it. */
    fun setAppVisible(context: Context, visible: Boolean) { appVisible = visible; update(context) }
    /** The courier dropped it on the ✕. */
    fun dismiss(context: Context) { dismissed = true; update(context) }

    fun shouldShow(routeActive: Boolean, appVisible: Boolean, allowed: Boolean, dismissed: Boolean = false) =
        routeActive && !appVisible && allowed && !dismissed
    fun allowed(context: Context): Boolean = Settings.canDrawOverlays(context)
    val shown: Boolean get() = view != null

    /** The finger is over the ✕: within [radius] of its center. */
    fun overTarget(x: Float, y: Float, centerX: Float, centerY: Float, radius: Float) =
        hypot(x - centerX, y - centerY) <= radius

    private fun update(context: Context) {
        val app = context.applicationContext
        if (shouldShow(routeActive, appVisible, allowed(app), dismissed)) show(app) else hide(app)
    }

    @SuppressLint("ClickableViewAccessibility") // The touch listener calls performClick on a tap.
    private fun show(context: Context) {
        if (view != null) return
        val density = context.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).roundToInt()
        val bubble = ImageView(context).apply {
            setImageResource(R.drawable.brand_bolt)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xFFFB673B.toInt()) }
            elevation = dp(6).toFloat()
            setPadding(dp(6), dp(6), dp(6), dp(6))
            contentDescription = "Voltar para o RpmDelivery"
            setOnClickListener { open(context) }
        }
        val params = WindowManager.LayoutParams(dp(56), dp(56), WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.END
            x = dp(12); y = dp(160)
        }
        val slop = ViewConfiguration.get(context).scaledTouchSlop
        var startX = 0; var startY = 0; var downX = 0f; var downY = 0f; var dragging = false; var over = false
        val windows = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        bubble.setOnTouchListener { touched, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x; startY = params.y; downX = event.rawX; downY = event.rawY
                    dragging = false; over = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX; val dy = event.rawY - downY
                    if (dragging || abs(dx) > slop || abs(dy) > slop) {
                        if (!dragging) showTarget(context)
                        dragging = true
                        // Anchored at the right edge: moving right brings it closer to the edge.
                        params.x = (startX - dx).roundToInt().coerceAtLeast(0)
                        params.y = (startY + dy).roundToInt().coerceAtLeast(0)
                        windows.updateViewLayout(touched, params)
                        // Over the ✕ it grows and the phone ticks once: letting go there closes the bubble.
                        val now = fingerOverTarget(event.rawX, event.rawY, dp(64).toFloat())
                        if (now != over) {
                            over = now
                            val scale = if (now) 1.25f else 1f
                            target?.animate()?.scaleX(scale)?.scaleY(scale)?.setDuration(120)?.start()
                            if (now) touched.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    hideTarget(context)
                    if (dragging && over) dismiss(context)
                    else if (!dragging && event.actionMasked == MotionEvent.ACTION_UP) touched.performClick()
                }
            }
            true
        }
        try { windows.addView(bubble, params); view = bubble } catch (_: RuntimeException) { /* Permission revoked meanwhile. */ }
    }

    /** The ✕ at the bottom center, only while the bubble is being dragged. Touches go through it. */
    private fun showTarget(context: Context) {
        if (target != null) return
        val density = context.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).roundToInt()
        val close = TextView(context).apply {
            text = "✕"
            textSize = 24f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL; setColor(0xCC1F2421.toInt()); setStroke(dp(2), Color.WHITE)
            }
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val params = WindowManager.LayoutParams(dp(64), dp(64), WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(72)
        }
        try {
            (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).addView(close, params)
            target = close
        } catch (_: RuntimeException) { }
    }

    private fun fingerOverTarget(x: Float, y: Float, radius: Float): Boolean {
        val close = target ?: return false
        if (close.width == 0) return false
        val at = IntArray(2).also { close.getLocationOnScreen(it) }
        return overTarget(x, y, at[0] + close.width / 2f, at[1] + close.height / 2f, radius)
    }

    private fun hideTarget(context: Context) {
        val current = target ?: return
        target = null
        try { (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(current) } catch (_: RuntimeException) { }
    }

    private fun hide(context: Context) {
        hideTarget(context)
        val current = view ?: return
        view = null
        try { (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(current) } catch (_: RuntimeException) { }
    }

    private fun open(context: Context) {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }
}
