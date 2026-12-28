package com.rpmdelivery.courier.ui.screens

import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.rpmdelivery.courier.R
import com.rpmdelivery.courier.auth.CourierRegistration
import com.rpmdelivery.courier.registration.BrazilianPhone
import com.rpmdelivery.courier.ui.components.AskSheet
import com.rpmdelivery.courier.ui.components.Group
import com.rpmdelivery.courier.ui.components.Page
import com.rpmdelivery.courier.ui.components.ProfilePhoto
import com.rpmdelivery.courier.ui.components.Quiet
import com.rpmdelivery.courier.ui.components.RoundButton
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.work.WorkState
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** "Meu cadastro": what the stores see when they approve a link. Only the photo changes here: the server keeps the rest as it is. */
@Composable
internal fun ProfileContent(
    registration: CourierRegistration, state: WorkState, onDelete: () -> Unit, onBack: () -> Unit,
    onPhoto: (suspend () -> ByteArray?) -> Unit = {}, onRemovePhoto: () -> Unit = {},
) {
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    val resolver = LocalContext.current.contentResolver
    // The system photo picker: no storage permission, the courier only shares the one image chosen.
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) onPhoto { withContext(Dispatchers.Default) { ProfilePhoto.squareJpeg(resolver, uri) } }
    }
    Page("Meu cadastro", onBack, help = "É o que a loja vê ao aprovar seu vínculo. Use uma foto do seu rosto, de frente. " +
        "Ainda não dá para alterar os outros dados pelo aplicativo.") {
        Feedback(state)
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box {
                Avatar(registration.name, state.photo, 112.dp)
                RoundButton(R.drawable.line_camera, if (state.photo != null) "Trocar foto" else "Adicionar foto",
                    Modifier.align(Alignment.BottomEnd).offset(x = 8.dp, y = 6.dp).background(MaterialTheme.colorScheme.background, CircleShape).padding(4.dp),
                    enabled = !state.photoSaving && !state.photoLoading, container = CoralFill, content = Color.White, size = 48.dp) {
                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
            }
            if (state.photoSaving) Text("Enviando foto…", fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
            Text(registration.name.ifBlank { "Motoboy" }, fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center, modifier = Modifier.padding(top = 12.dp))
            Text(if (registration.hasStoredPhone) BrazilianPhone.format(registration.phone.removePrefix("+55")) else "Celular não informado",
                fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Group {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 18.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f).semantics(mergeDescendants = true) { }) {
                    Text(registration.model.ifBlank { "Moto não informada" }, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold)
                    if (registration.color.isNotBlank()) Text(registration.color, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (registration.plate.isNotBlank()) Plate(registration.plate)
            }
        }
        Spacer(Modifier.weight(1f))
        if (state.photo != null) Quiet("Remover foto", state.photoSaving) { confirmRemove = true }
        // Quiet, at the bottom, and always behind a confirmation: it cannot be undone.
        Quiet(if (state.busy) "Excluindo a conta…" else "Excluir minha conta", state.busy, danger = true) { confirmDelete = true }
    }
    if (confirmRemove) AskSheet("Remover sua foto?", "As lojas voltam a ver só as suas iniciais.", yes = "Remover",
        onYes = { confirmRemove = false; onRemovePhoto() }, no = "Manter a foto", onNo = { confirmRemove = false })
    if (confirmDelete) AskSheet("Excluir sua conta?",
        "Apagamos seu nome, celular, dados da moto, seu histórico de localização e seu acesso ao aplicativo. " +
            "As lojas guardam só o registro das entregas e dos valores, sem o seu nome. Não dá para desfazer.",
        yes = "Excluir conta", onYes = { confirmDelete = false; onDelete() }, no = "Manter minha conta", onNo = { confirmDelete = false }, danger = true)
}

/** The motorcycle's plate as it is on the street: white, with the blue band. */
@Composable
private fun Plate(plate: String) {
    val density = LocalDensity.current
    val shape = RoundedCornerShape(8.dp)
    Column(Modifier.width(128.dp).clip(shape).background(Color.White).border(2.dp, Color(0xFF20262A), shape)
        .semantics(mergeDescendants = true) { contentDescription = "Placa" }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().height(15.dp).background(Color(0xFF1D3F94)), contentAlignment = Alignment.Center) {
            Text("BRASIL", fontSize = with(density) { 9.dp.toSp() }, lineHeight = with(density) { 12.dp.toSp() }, fontWeight = FontWeight.Bold,
                letterSpacing = 0.12.em, color = Color.White)
        }
        Text(plate, fontSize = with(density) { 24.dp.toSp() }, lineHeight = with(density) { 34.dp.toSp() }, fontWeight = FontWeight.Bold,
            letterSpacing = 0.03.em, color = Color(0xFF14191C), maxLines = 1)
    }
}

/** The courier's photo in a circle, or the initials while there is none. */
@Composable
internal fun Avatar(name: String, photo: ByteArray?, size: Dp) {
    val image = remember(photo) {
        photo?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() }
    }
    if (image != null) Image(image, contentDescription = "Sua foto", contentScale = ContentScale.Crop,
        modifier = Modifier.size(size).clip(CircleShape).testTag("profile-photo"))
    else Box(Modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant)
        .semantics { contentDescription = "Sem foto" }, contentAlignment = Alignment.Center) {
        Text(initials(name), fontSize = with(LocalDensity.current) { (size * 0.34f).toSp() }, fontWeight = FontWeight.Bold)
    }
}

/** "Ana Paula Souza" → "AS"; "?" without a name. */
internal fun initials(name: String): String {
    val words = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return "?"
    val first = words.first().take(1)
    val last = if (words.size > 1) words.last().take(1) else ""
    return (first + last).uppercase(Locale.forLanguageTag("pt-BR"))
}
