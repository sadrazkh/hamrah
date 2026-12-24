package hamrah

import android.content.Context
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.ui.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AssistantStyleTest {
    @Test fun safeStyleAndScope() {
        assertEquals("سام", safeName("  سام\u202e "))
        assertEquals(24, safeName("a".repeat(30)).length)
        assertEquals("Open today 3 · Overdue 2", assistantGuide(false, true, false, 3, 2))
        assertTrue(assistantGuide(false, false, true, 1, 2).startsWith("Ready 1 · Needs details 2"))
        assertTrue(assistantGuide(true, false, false, 0, 0).contains("هزینه"))
        assertTrue(assistantGuide(true, true, false, 12, 0).contains("باقی‌ماندهٔ امروز ۱۲ · عقب‌افتاده ۰"))
    }

    @Test fun briefAndHiddenPreferencesDoNotRemoveEssentialReplies() {
        val english = AssistantPresentation(tone = "warm", brief = true, language = "en",
            hideTools = true, hideOverview = true)
        assertEquals("Task saved", assistantReply(english, true, AssistantReply.TASK))
        assertEquals("Complete the missing details.", assistantReply(english, true, AssistantReply.CLARIFY))
        assertEquals("انجام شد. خرید ثبت شد", assistantReply(english.copy(brief = false, language = "fa"), false,
            AssistantReply.EXPENSE))
        assertTrue(AssistantPresentation().persian(true))
        assertFalse(AssistantPresentation().persian(false))
    }

    @Test fun resettingGuestPresentationLeavesCloudAndOtherSettings() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val prefs = context.getSharedPreferences("assistant-style-test", Context.MODE_PRIVATE)
        val cloud = "server/owner/workspace"
        prefs.edit {
            clear()
            putBoolean("guest/hideOverview", true)
            putString("guest/name", "Example")
            putBoolean("$cloud/hideTools", true)
            putString("$cloud/language", "fa")
            putString("$cloud/name", "Other")
        }
        try {
            assertTrue(prefs.presentation("guest").hideOverview)
            assertTrue(prefs.presentation(cloud).hideTools)
            prefs.resetAssistantStyle("guest")
            assertEquals(AssistantPresentation(), prefs.presentation("guest"))
            assertFalse(prefs.contains("guest/name"))
            assertEquals("Other", prefs.getString("$cloud/name", null))
            assertEquals("fa", prefs.presentation(cloud).language)
        } finally { prefs.edit { clear() } }
    }
}
