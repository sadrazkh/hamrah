package hamrah

import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.planning.TimeBlock
import hamrah.planning.suggestFreeTime
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FreeTimeTest {
    private fun JSONArray.block() = TimeBlock(getInt(0), getInt(1))

    @Test fun freeTimeMatchesSharedPersianAndEnglishCases() {
        val source = requireNotNull(javaClass.classLoader?.getResourceAsStream("free-time.json"))
        val vectors = JSONArray(source.bufferedReader().use { it.readText() })
        val languages = mutableSetOf<String>()
        repeat(vectors.length()) { index ->
            val v = vectors.getJSONObject(index)
            languages.add(v.getString("locale"))
            val raw = v.getJSONArray("occupied")
            val occupied = List(raw.length()) { if (raw.isNull(it)) null else raw.getJSONArray(it).block() }
            val before = occupied.toList()
            val expected = v.optJSONArray("expected")?.let { values ->
                List(values.length()) { values.getJSONArray(it).block() }
            }
            assertEquals(v.getString("label"), expected,
                suggestFreeTime(v.getJSONArray("window").block(), v.getInt("duration"), occupied))
            assertEquals(before, occupied)
        }
        assertEquals(setOf("fa-IR", "en"), languages)
    }
}
