package hamrah

import hamrah.ui.*
import org.junit.Assert.*
import org.junit.Test

class AssistantStyleTest {
    @Test fun safeStyleAndScope() {
        assertEquals("سام", safeName("  سام\u202e "))
        assertEquals(24, safeName("a".repeat(30)).length)
        assertEquals("Open today 3 · Overdue 2", assistantGuide(false, true, false, 3, 2))
        assertTrue(assistantGuide(false, false, true, 1, 2).startsWith("Ready 1 · Needs details 2"))
        assertTrue(assistantGuide(true, false, false, 0, 0).contains("هزینه"))
    }
}
