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

// 1.0.8 keeps the 1.0.7 notes: most couriers come straight from 1.0.6.
val RELEASE_NOTES = ReleaseNotes("1.0.8", listOf(
    "Conversa com os clientes" to "No balão do canto de cima agora tem duas abas: Loja e Clientes. Fale com o cliente de cada parada enquanto o pedido está na rua. Pedidos do iFood não têm essa conversa.",
    "Resumo de hoje" to "Toque no valor do topo para ver as entregas e os ganhos do dia. \"Ver histórico completo\" mostra os outros dias.",
    "Modo escuro" to "No menu, o botão de sol e lua troca entre claro e escuro. O app começa no mesmo modo do celular.",
    "Entrega concluída" to "Ao confirmar a entrega aparece um ✓, a próxima parada entra deslizando e o valor do topo sobe contando.",
    "Rota liberada" to "Quando a loja libera a rota e a tela acende, o app abre direto na rota para iniciar, mesmo que a conversa estivesse aberta.",
    "Rota inteira no Google Maps" to "\"Ver a rota inteira no Google Maps\" abre com todas as paradas já no primeiro toque.",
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
