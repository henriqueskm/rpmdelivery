package com.rpmdelivery.courier.ui.screens

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.ui.theme.Stage
import com.rpmdelivery.courier.ui.theme.StageColors

/** At most this many riders are drawn: with more, the number above says the rest. */
private const val RIDERS_SHOWN = 3
private val LineMoves = tween<Dp>(800, easing = CubicBezierEasing(0.65f, 0f, 0.2f, 1f))

/**
 * The street in front of the store: its name on the sign, who waits ahead, in gray, and the courier last,
 * under "Você". When the line moves, who left rides past the store and the others move up. A drawing of
 * what the text above says: a screen reader hears only the store's name.
 */
@Composable
internal fun QueueScene(storeName: String, position: Int?, modifier: Modifier = Modifier) {
    val stage = Stage
    BoxWithConstraints(modifier.clipToBounds().clearAndSetSemantics { contentDescription = "Loja $storeName" }) {
        // Everything grows together on taller screens.
        val scale = (maxHeight / 200.dp).coerceIn(1f, 1.5f)
        val width = maxWidth
        Canvas(Modifier.fillMaxSize()) {
            drawStreet(stage)
            drawStore(stage, scale)
        }
        Sign(storeName, stage, scale, Modifier.align(Alignment.BottomEnd).padding(end = 8.dp * scale, bottom = 33.dp + 106.dp * scale))
        val rider = 112.dp * scale
        // The first in line stops at the store's door; the others behind, closer together when there are more.
        val first = width - rider * 1.36f
        val shown = (position ?: 1).coerceIn(1, RIDERS_SHOWN)
        val step = if (shown > 1) minOf(rider * 0.78f, (first - 4.dp) / (shown - 1)) else 0.dp
        val motion = rememberMotion()
        // Counted from the courier (0) to who is right ahead (1) and so on: that is what stays when the line moves.
        for (ahead in RIDERS_SHOWN - 1 downTo 0) {
            val inLine = ahead < shown
            val x by animateDpAsState(if (inLine) first - step * (shown - 1 - ahead) else width + 30.dp,
                if (motion) LineMoves else snap(), label = "rider-x")
            val alpha by animateFloatAsState(if (inLine) 1f else 0f, if (motion) tween(400, if (inLine) 0 else 300) else snap(), label = "rider-alpha")
            if (alpha > 0f) Rider(rider, mine = ahead == 0, stage, Modifier.align(Alignment.BottomStart).absoluteOffset { IntOffset(x.roundToPx(), 0) }.padding(bottom = 9.dp).alpha(alpha))
        }
    }
}

/** Above this many letters the sign writes smaller and takes a third line: the store's name is never cut short. */
private const val LONG_NAME = 26

/** The store's whole name, hanging over the awning. Drawn: it keeps its size with any font setting. */
@Composable
private fun Sign(name: String, stage: StageColors, scale: Float, modifier: Modifier) {
    val density = LocalDensity.current
    val long = name.length > LONG_NAME
    Box(modifier.width((if (long) 150.dp else 132.dp) * scale), contentAlignment = Alignment.BottomCenter) {
        Text(name, fontSize = with(density) { (if (long) 13.dp else 16.dp).toSp() }, lineHeight = with(density) { (if (long) 16.dp else 19.dp).toSp() },
            fontWeight = FontWeight.Bold, color = stage.signText, textAlign = TextAlign.Center, maxLines = if (long) 3 else 2, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.background(stage.sign, RoundedCornerShape(8.dp)).padding(horizontal = 11.dp, vertical = 5.dp))
    }
}

/** One motorcycle in line: the courier's in color under "Você", the others in gray. */
@Composable
private fun Rider(width: Dp, mine: Boolean, stage: StageColors, modifier: Modifier) {
    val picture = painterResource(R.drawable.courier_rider)
    val gray = remember(stage) { ColorFilter.colorMatrix(grayscale(stage.othersBrightness)) }
    val height = width * (picture.intrinsicSize.height / picture.intrinsicSize.width)
    Box(modifier.size(width, height)) {
        Canvas(Modifier.fillMaxSize()) {
            drawOval(Color(0x59000000), Offset(size.width * 0.06f, size.height - 4.dp.toPx()), Size(size.width * 0.9f, 7.dp.toPx()))
            if (stage.outline.alpha > 0f) {
                val line = 1.dp.toPx()
                val tint = ColorFilter.tint(stage.outline)
                for ((dx, dy) in listOf(-line to 0f, line to 0f, 0f to -line, 0f to line))
                    translate(dx, dy) { with(picture) { draw(size, colorFilter = tint) } }
            }
            with(picture) { draw(size, colorFilter = if (mine) null else gray) }
        }
        if (mine) {
            val density = LocalDensity.current
            val pill = RoundedCornerShape(100.dp)
            Text("Você", fontSize = with(density) { 15.dp.toSp() }, lineHeight = with(density) { 20.dp.toSp() }, fontWeight = FontWeight.Bold,
                color = Color.White, maxLines = 1,
                modifier = Modifier.absoluteOffset(x = width * 0.05f, y = (-8).dp).background(Color.White, pill).padding(2.5.dp)
                    .background(CoralFill, pill).padding(horizontal = 11.dp, vertical = 3.dp))
        }
    }
}

/** Gray by how bright each color looks, times [brightness]. */
private fun grayscale(brightness: Float) = ColorMatrix(FloatArray(20)).apply {
    for (row in 0..2) { this[row, 0] = 0.2126f * brightness; this[row, 1] = 0.7152f * brightness; this[row, 2] = 0.0722f * brightness }
    this[3, 3] = 1f
}
