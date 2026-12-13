package com.rpmdelivery.courier.work

import android.content.Context
import androidx.core.content.edit

/**
 * The first-access walkthrough ("passo a passo"): each screen of the courier's day with its picture.
 * It opens by itself once, the first time a courier with a complete profile reaches Início on a new
 * install; a courier who already used the app and only updated it finds it in Ajuda instead.
 */
object TutorialSeen {
    private const val PREFS = "rpm_app"
    private const val KEY = "tutorial"
    const val PENDING = "pending"
    const val SEEN = "seen"

    /**
     * Called when the app starts (MainActivity), before anyone signs in: decides once per phone whether
     * the walkthrough waits for the first Início. Deciding at the start, not at Início, keeps a fresh
     * install that is updated before the courier finishes the profile on the "show it" side.
     */
    fun settle(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val next = tutorialStart(prefs.getString(KEY, null), freshInstall(context))
        if (next != prefs.getString(KEY, null)) prefs.edit { putString(KEY, next) }
    }

    /** Whether Início opens the walkthrough now. Never before [settle]: screens in tests start without it. */
    fun due(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) == PENDING

    fun markSeen(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putString(KEY, SEEN) }
}

/**
 * What the phone keeps after the app starts: an answer already recorded stays; with none, a fresh install
 * waits for the walkthrough and an update from a version without it (a courier who knows the app) does not.
 */
fun tutorialStart(stored: String?, freshInstall: Boolean): String = when {
    stored == TutorialSeen.PENDING || stored == TutorialSeen.SEEN -> stored
    freshInstall -> TutorialSeen.PENDING
    else -> TutorialSeen.SEEN
}
