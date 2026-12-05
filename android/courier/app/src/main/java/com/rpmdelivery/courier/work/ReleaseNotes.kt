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

val RELEASE_NOTES = ReleaseNotes("1.0.14", listOf(
    "Confira os itens com o cliente" to "Ao chegar no cliente (deslizando ou pelo GPS), os itens do pedido aparecem grandes na tela, mesmo se você já olhou a lista no caminho. Confira com o cliente e toque em \"Conferi com o cliente\": só depois disso dá para confirmar a entrega ou digitar o código do iFood. A lista só aparece quando o pedido veio com os itens (iFood ou impressora).",
    "Faltou item? A loja resolve" to "Em \"Faltou item\", marque o que faltou e toque em \"Avisar a loja\". Entregue o resto e siga a rota: a loja manda o que faltou com outro motoboy ou devolve o valor ao cliente. Para ver a lista de novo, use \"Ver itens do pedido\".",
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

    private fun freshInstall(context: Context): Boolean = runCatching {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            context.packageManager.getPackageInfo(context.packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0))
        else @Suppress("DEPRECATION") context.packageManager.getPackageInfo(context.packageName, 0)
        info.firstInstallTime == info.lastUpdateTime
    }.getOrDefault(true)
}
