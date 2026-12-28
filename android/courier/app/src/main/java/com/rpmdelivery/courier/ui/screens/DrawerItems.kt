package com.rpmdelivery.courier.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.BuildConfig
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.ui.components.Segment
import com.rpmdelivery.courier.ui.components.Segments
import com.rpmdelivery.courier.ui.theme.Amber
import com.rpmdelivery.courier.ui.theme.Green
import com.rpmdelivery.courier.ui.theme.SoftAmber
import com.rpmdelivery.courier.ui.theme.SoftGreen
import com.rpmdelivery.courier.ui.theme.ThemeMode
import com.rpmdelivery.courier.ui.theme.ThemePreference
import com.rpmdelivery.courier.work.Section
import com.rpmdelivery.courier.work.Shift

/** The privacy policy page on the site, the same one given to Google's app registration. */
const val PRIVACY_URL = "https://rpmdelivery.vercel.app/privacidade"

/** Each part of the menu with its symbol, so the courier finds it at a glance. */
private fun Section.icon(): Int = when (this) {
    Section.Home -> R.drawable.line_home
    Section.Stores -> R.drawable.line_store
    Section.Earnings -> R.drawable.line_wallet
    Section.Profile -> R.drawable.line_person
    Section.Alerts -> R.drawable.line_bell
    Section.Help -> R.drawable.line_help
    Section.Feedback -> R.drawable.line_report
}

/** What goes together: the work, the courier's own things, and help. */
private val Groups = listOf(
    listOf(Section.Home, Section.Earnings, Section.Stores),
    listOf(Section.Profile, Section.Alerts),
    listOf(Section.Help, Section.Feedback),
)

/** The menu's content: who is signed in, the parts of the app, the appearance and "Sair". Also drawn small in the tutorial. */
@Composable
internal fun DrawerItems(
    registration: CourierRegistration,
    shift: Shift?,
    current: Section,
    pendingStores: Int,
    alertsOff: Int,
    photo: ByteArray?,
    onSelect: (Section) -> Unit,
    onClose: () -> Unit,
    onSignOut: () -> Unit,
) {
    // On a tall screen the version stays at the foot.
    BoxWithConstraints {
        Column(Modifier.verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 10.dp, vertical = 12.dp)) {
            Row(Modifier.fillMaxWidth().padding(start = 10.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(13.dp)) {
                // A picture of who is named beside it.
                Box(Modifier.clearAndSetSemantics { }) { Avatar(registration.name, photo, 48.dp) }
                Column(Modifier.weight(1f)) {
                    Text(registration.name.ifBlank { "Motoboy" }, fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.Bold,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
                    Text(if (shift != null) "Em turno · ${shift.restaurantName}" else "Sem turno", fontSize = 14.sp, lineHeight = 19.sp,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) {
                    Icon(painterResource(R.drawable.line_close), contentDescription = "Fechar menu", modifier = Modifier.size(22.dp))
                }
            }
            Groups.forEach { group ->
                group.forEach { section ->
                    Option(section.label, section.icon(), section == current, onClick = { onSelect(section) }) {
                        if (section == Section.Stores && pendingStores > 0) Count(pendingStores, "$pendingStores aguardando",
                            MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.colorScheme.onSurface)
                        if (section == Section.Alerts && alertsOff > 0) Count(alertsOff, if (alertsOff == 1) "1 desligado" else "$alertsOff desligados",
                            SoftAmber, Amber)
                    }
                }
                MenuDivider()
            }
            Appearance()
            MenuDivider()
            Option("Sair", R.drawable.line_logout, selected = false, onClick = onSignOut)
            Spacer(Modifier.weight(1f))
            val uriHandler = LocalUriHandler.current
            Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Versão ${BuildConfig.VERSION_NAME}", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                TextButton(onClick = { uriHandler.openUri(PRIVACY_URL) },
                    modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Política de privacidade" }) {
                    Text("Privacidade", fontSize = 13.sp, fontWeight = FontWeight.Normal, textDecoration = TextDecoration.Underline,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun MenuDivider() = HorizontalDivider(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), color = MaterialTheme.colorScheme.outlineVariant)

@Composable
private fun Option(label: String, icon: Int, selected: Boolean, onClick: () -> Unit, end: @Composable () -> Unit = {}) {
    val content = if (selected) Green else MaterialTheme.colorScheme.onSurface
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(13.dp)).background(if (selected) SoftGreen else Color.Transparent)
        .selectable(selected = selected, role = Role.Tab, onClick = onClick).heightIn(min = 50.dp).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(15.dp)) {
        Icon(painterResource(icon), contentDescription = null, tint = if (selected) Green else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(22.dp))
        Text(label, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, color = content,
            modifier = Modifier.weight(1f))
        end()
    }
}

/** How many wait for the courier in that part, read out whole. */
@Composable
private fun Count(count: Int, name: String, background: Color, content: Color) = Text("$count", fontSize = 14.sp, fontWeight = FontWeight.Bold,
    color = content, textAlign = TextAlign.Center, modifier = Modifier.clearAndSetSemantics { contentDescription = name }
        .background(background, RoundedCornerShape(100.dp)).padding(horizontal = 8.dp, vertical = 2.dp).widthIn(min = 10.dp))

/** "Aparência": always light, always dark, or as the phone is. Kept on this phone. */
@Composable
private fun Appearance() {
    val context = LocalContext.current
    val theme = ThemePreference.mode(context).collectAsState().value ?: ThemeMode.System
    Text("Aparência", fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 12.dp, bottom = 6.dp))
    Segments(listOf(Segment(ThemeMode.Light.label, R.drawable.line_sun), Segment(ThemeMode.Dark.label, R.drawable.line_moon),
        Segment(ThemeMode.System.label, R.drawable.line_phone, name = "Igual ao celular")), theme.ordinal) { ThemePreference.set(context, ThemeMode.entries[it]) }
}
