package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.ui.components.Explanation
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.GroupDivider
import com.rpmdelivery.courier.ui.components.GroupLabel
import com.rpmdelivery.courier.ui.components.HelpDot
import com.rpmdelivery.courier.ui.components.IconTile
import com.rpmdelivery.courier.ui.components.Line
import com.rpmdelivery.courier.ui.components.MiniButton
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.TileTone
import com.rpmdelivery.courier.ui.theme.Amber
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.GreenFill
import com.rpmdelivery.courier.ui.theme.SoftAmber

/** "Avisos e permissões": first whether the phone will ring, then each thing it depends on. */
@Composable
internal fun AlertsContent(checks: List<AlertCheck>, onBack: () -> Unit) {
    val off = checks.off().size
    val (optional, needed) = checks.partition { it.optional }
    Page("Avisos e permissões", onBack) {
        if (off == 0) Answer("Tudo pronto", "O celular toca mesmo com a tela apagada.", R.drawable.line_bell, GreenFill, Color.White, Color.White)
        else Answer(if (off == 1) "Falta ligar 1 item" else "Falta ligar $off itens", "O celular pode não tocar na sua vez.",
            R.drawable.line_warning, SoftAmber, MaterialTheme.colorScheme.onSurface, Amber)
        CheckGroup(needed)
        if (optional.isNotEmpty()) {
            GroupLabel("Opcional")
            CheckGroup(optional)
        }
    }
}

@Composable
private fun Answer(title: String, text: String, icon: Int, background: Color, content: Color, tint: Color) {
    Surface(color = background, contentColor = content, shape = RoundedCornerShape(20.dp), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(18.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Icon(painterResource(icon), contentDescription = null, tint = tint, modifier = Modifier.size(32.dp))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontSize = 20.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold)
                Text(text, fontSize = 15.sp, lineHeight = 20.sp)
            }
        }
    }
}

@Composable
private fun CheckGroup(checks: List<AlertCheck>) = Group {
    checks.forEachIndexed { index, check ->
        if (index > 0) GroupDivider()
        CheckLine(check)
    }
}

@Composable
private fun CheckLine(check: AlertCheck) {
    var open by rememberSaveable(check.title) { mutableStateOf(false) }
    Line(check.title, check.why, leading = {
        IconTile(check.icon, if (check.on) TileTone.Good else if (check.optional) TileTone.Neutral else TileTone.Attention)
    }) {
        if (check.more != null) HelpDot(check.title, open) { open = it }
        if (check.on) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            Icon(painterResource(R.drawable.line_check), contentDescription = null, tint = Green, modifier = Modifier.size(18.dp))
            Text("Ligado", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Green, maxLines = 1)
        } else MiniButton("Ativar", name = "Ativar ${check.title}", onClick = check.fix)
    }
    if (open && check.more != null) Explanation(check.more, Modifier.padding(start = 72.dp, end = 16.dp, bottom = 14.dp))
}
