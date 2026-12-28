package com.rpmdelivery.courier.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R

/**
 * A part of the menu: the way back and its name fixed on top, the rest scrolling under them. What needs
 * explaining waits behind the "?" beside the name. The content is as tall as the screen at least, so a
 * weight in it pushes what comes last to the bottom.
 */
@Composable
internal fun Page(title: String, onBack: () -> Unit, help: String? = null, content: @Composable ColumnScope.() -> Unit) {
    var explaining by rememberSaveable(title) { mutableStateOf(false) }
    Column(Modifier.widthIn(max = 480.dp).fillMaxSize()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) {
                Icon(painterResource(R.drawable.line_back), contentDescription = "Voltar ao início", tint = MaterialTheme.colorScheme.onSurface)
            }
            Text(title, fontSize = 21.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).padding(start = 8.dp).semantics { heading() })
            if (help != null) HelpDot(title, explaining) { explaining = it }
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            val screen = maxHeight
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = screen)
                .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (explaining && help != null) Explanation(help, Modifier.padding(start = 4.dp, end = 4.dp, bottom = 6.dp))
                content()
            }
        }
    }
}

/** The large title of a screen without a list: what is asked of the courier now. */
@Composable
internal fun Opening(title: String, text: String? = null) {
    Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 12.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, fontSize = 34.sp, lineHeight = 37.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.03).em,
            modifier = Modifier.semantics { heading() })
        text?.let { Text(it, fontSize = 17.sp, lineHeight = 24.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

/** A value read at a glance: "R$ 612,00". */
@Composable
internal fun BigValue(text: String) = Text(text, fontSize = 44.sp, lineHeight = 48.sp, fontWeight = FontWeight.ExtraBold,
    letterSpacing = (-0.035).em, style = tabular())

/** Digits all the same width, so values line up and a counting value does not shake. */
@Composable
internal fun tabular(): TextStyle = LocalTextStyle.current.copy(fontFeatureSettings = "tnum")
