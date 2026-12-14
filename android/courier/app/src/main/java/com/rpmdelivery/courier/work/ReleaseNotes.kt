package com.rpmdelivery.courier.work

import android.content.Context
import android.os.Build
import androidx.core.content.edit

/**
 * "Novidades": what changed in this version, in the courier's words. Shown once after an update (never on a
 * fresh install: there is nothing "new" to someone who just arrived) and kept in Ajuda. Each release
 * replaces [RELEASE_NOTES]; the same text goes on the GitHub release page.
 */
data class ReleaseNotes(val version: String, val items: List<Pair<String, String>>)

val RELEASE_NOTES = ReleaseNotes("1.0.17", listOf(
    "Código de entrega da loja" to "Algumas lojas agora pedem um código na entrega, também fora do iFood. Quando aparecer \"Digitar código de entrega\", peça ao cliente os 4 últimos números do telefone dele e digite no app. Errou? Peça de novo. Se o cliente não souber, fale com a loja.",
    "Passo a passo do app" to "Em Ajuda, toque em \"Ver o passo a passo do app\" para rever cada tela: turno, fila, rota e entregas.",
))

/**
 * Whether the notes are due: this version was not seen yet, and the app was updated, not just installed
 * ([seen] = -1 means never recorded, which a fresh install and an update from 1.0.5 have in common).
 */
fun notesDue(seen: Int, current: Int, freshInstall: Boolean): Boolean = seen < current && !(seen < 0 && freshInstall)

/** Remembers on this phone which version's notes were shown. Nothing personal: only a version number. */
object NotesSeen {
    private const val PREFS = "rpm_app"
    private const val KEY = "notesSeenVersion"

    fun due(context: Context, current: Int): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val seen = prefs.getInt(KEY, -1)
        val due = notesDue(seen, current, freshInstall(context))
        // A fresh install starts with this version already "seen": the next update shows its own notes.
        if (!due && seen < current) prefs.edit { putInt(KEY, current) }
        return due
    }

    fun markSeen(context: Context, current: Int) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putInt(KEY, current) }
}

/** This app was installed and never updated since: the first time on this phone. */
internal fun freshInstall(context: Context): Boolean = runCatching {
    val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
        context.packageManager.getPackageInfo(context.packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0))
    else @Suppress("DEPRECATION") context.packageManager.getPackageInfo(context.packageName, 0)
    info.firstInstallTime == info.lastUpdateTime
}.getOrDefault(true)
