package hamrah

import hamrah.ui.account.wave
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.*
import org.junit.Test

class OnlineVoiceTest {
    @Test fun boundedPcm() {
        val clip = wave(ByteArray(160000))
        assertEquals(160044, clip.size)
        val header = ByteBuffer.wrap(clip).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(16000, header.getInt(24))
        assertEquals(160000, header.getInt(40))
        assertTrue(runCatching { wave(ByteArray(160002)) }.isFailure)
        assertTrue(runCatching { wave(ByteArray(1)) }.isFailure)
    }
}
