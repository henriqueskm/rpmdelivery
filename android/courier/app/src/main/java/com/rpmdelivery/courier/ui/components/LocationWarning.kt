package com.rpmdelivery.courier.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.rpmdelivery.courier.shift.LocationCheck
import com.rpmdelivery.courier.ui.theme.Coral
import com.rpmdelivery.courier.ui.theme.CoralFill
import com.rpmdelivery.courier.ui.theme.SoftCoral
import com.rpmdelivery.courier.work.LocationCopy
import com.rpmdelivery.courier.work.LocationProblem

/**
 * What is wrong with the location now, read again when the phone's switch moves and each time the app
 * comes back to the screen (from the settings page, for example).
 */
@Composable
fun rememberLocationProblem(): MutableState<LocationProblem?> {
    val context = LocalContext.current
    val problem = remember { mutableStateOf(LocationCheck.problem(context)) }
    DisposableEffect(context) {
        val stop = LocationCheck.watch(context) { problem.value = LocationCheck.problem(context) }
        onDispose { stop() }
    }
    LifecycleResumeEffect(Unit) {
        problem.value = LocationCheck.problem(context)
        onPauseOrDispose { }
    }
    return problem
}

/**
 * The card in the middle of the route when the location goes off. It cannot be closed by a tap outside:
 * the courier either turns it on or says "Agora não", and it comes back (see WorkScreen).
 */
@Composable
fun LocationAlert(problem: LocationProblem, onFix: () -> Unit, onLater: () -> Unit) {
    AlertDialog(
        onDismissRequest = { },
        properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
        modifier = Modifier.testTag("location-alert"),
        title = { Text(LocationCopy.title(problem)) },
        text = { Text(LocationCopy.text(problem), style = MaterialTheme.typography.bodyLarge) },
        confirmButton = {
            Button(onClick = onFix, shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = CoralFill, contentColor = Color.White),
                modifier = Modifier.heightIn(min = 48.dp)) {
                Text(LocationCopy.action(problem), fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onLater, modifier = Modifier.heightIn(min = 48.dp)) { Text("Agora não") }
        },
    )
}

/** The line that stays on the route while the location is off, under the progress bar. */
@Composable
fun LocationOffCard(problem: LocationProblem, onFix: () -> Unit) {
    Surface(color = SoftCoral, contentColor = MaterialTheme.colorScheme.onSurface, shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth().testTag("location-off")) {
        Column(Modifier.padding(start = 14.dp, top = 12.dp, end = 6.dp, bottom = 4.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(LocationCopy.title(problem), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold,
                color = Coral, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            Text("A loja e o cliente não veem você no mapa.", style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onFix, modifier = Modifier.heightIn(min = 48.dp)) { Text(LocationCopy.action(problem)) }
        }
    }
}
