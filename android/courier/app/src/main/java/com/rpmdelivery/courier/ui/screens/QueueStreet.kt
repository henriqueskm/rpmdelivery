package com.rpmdelivery.courier.ui.screens

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import com.rpmdelivery.courier.ui.theme.StageColors

/** Drawn on a 400 x 130 grid: the roofs of the houses behind, down to the sidewalk, and their windows. */
private val Houses: Path = path("M0 130V62l26-20 26 20v14h22V34h44v28l30-24 30 24v18h18V22h50v44l28-22 28 22h16V40h84v90z")
private val HouseWindows: Path = path(
    "M84 46h9v11h-9zM100 46h9v11h-9zM84 66h9v11h-9zM21 70h10v12H21zM206 34h9v11h-9zM222 54h9v11h-9zM143 72h10v12h-10z")
private val Awning: Path = path("M8 34h156v22H2z")
private val AwningStripes: List<Path> = List(4) { path("M${8 + 44 * it} 34h22l-2 22a11 9 0 0 1-22 0z") }
private val AwningScallops: List<Path> = List(4) { path("M${28 + 44 * it} 56a11 9 0 0 0 22 0z") }

private fun path(data: String): Path = PathParser().parsePathString(data).toPath()

/** The sidewalk, 30 dp tall, and the houses standing on it, as wide as the screen. */
internal fun DrawScope.drawStreet(stage: StageColors) {
    val sidewalk = 30.dp.toPx()
    val factor = maxOf(size.width / 400f, size.height * 0.62f / 130f)
    translate(0f, size.height - sidewalk - 130f * factor) {
        scale(factor, factor, Offset.Zero) {
            drawPath(Houses, stage.ground, alpha = 0.62f)
            drawPath(HouseWindows, stage.houseWindow, alpha = 0.62f)
        }
    }
    drawRect(stage.ground, Offset(0f, size.height - sidewalk), Size(size.width, sidewalk))
}

/**
 * The store at the right end, a little cut by the edge: wall, lit window, door and the striped awning,
 * on a 164 x 140 grid. At night the window lights the sidewalk.
 */
internal fun DrawScope.drawStore(stage: StageColors, scale: Float) {
    val unit = scale * 1.dp.toPx()
    drawOval(stage.light, Offset(size.width - 8.dp.toPx() - 150 * unit, size.height - 25.dp.toPx()), Size(150 * unit, 20.dp.toPx()))
    translate(size.width + 14.dp.toPx() - 164 * unit, size.height - 28.dp.toPx() - 140 * unit) {
        scale(unit, unit, Offset.Zero) {
            drawRect(stage.wall, Offset(6f, 34f), Size(158f, 106f))
            drawRect(stage.wallShade, Offset(6f, 128f), Size(158f, 12f))
            drawRoundRect(stage.shopWindow, Offset(18f, 66f), Size(62f, 50f), CornerRadius(4f))
            drawRect(Color(0x22000000), Offset(18f, 100f), Size(62f, 16f))
            drawRect(stage.wall, Offset(47f, 66f), Size(4f, 50f))
            drawRect(stage.door, Offset(94f, 66f), Size(40f, 74f))
            drawRect(stage.wallShade, Offset(94f, 66f), Size(40f, 74f), style = Stroke(5f))
            drawCircle(stage.wallShade, 3f, Offset(126f, 106f))
            drawPath(Awning, stage.awning)
            AwningStripes.forEach { drawPath(it, stage.awningStripe) }
            AwningScallops.forEach { drawPath(it, stage.awning) }
        }
    }
}
