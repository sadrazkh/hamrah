package hamrah

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.protection.*
import hamrah.sync.CloudState
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class ProtectionTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    @Test fun periodicJobsAreIndependentAndBoundToOneAccount() {
        val scheduler = requireNotNull(context.getSystemService(JobScheduler::class.java))
        val state = CloudState(origin = "https://example.invalid", ownerId = "actor", workspaceId = "test")
        assertNull(CloudState().identity())
        assertTrue(runCatching { context.enableCloud(CloudState()) }.isFailure)
        try {
            context.enableCloud(state)
            context.scheduleJob(BACKUP)
            val digest = context.control.getString("cloud", null)
            assertEquals(state.identity(), digest)
            assertNotEquals(state.copy(origin = "https://other.invalid").identity(), digest)
            assertNotEquals(state.copy(ownerId = "other").identity(), digest)
            assertNotEquals(state.copy(workspaceId = "other").identity(), digest)
            val cloud = requireNotNull(scheduler.getPendingJob(CLOUD))
            assertTrue(cloud.isPersisted && cloud.isPeriodic && cloud.isRequireBatteryNotLow)
            assertEquals(30L * 60000, cloud.intervalMillis)
            @Suppress("DEPRECATION")
            assertEquals(JobInfo.NETWORK_TYPE_ANY, cloud.networkType)
            context.stopCloud()
            assertNull(scheduler.getPendingJob(CLOUD))
            assertFalse(context.control.contains("cloud"))
            val backup = requireNotNull(scheduler.getPendingJob(BACKUP))
            assertTrue(backup.isPersisted && backup.isPeriodic)
            assertEquals(DAY / 4, backup.intervalMillis)
        } finally {
            context.stopCloud()
            scheduler.cancel(BACKUP)
        }
    }

    @Test fun backupChecksTheLastSuccessfulExportAndOnlySupportedIntervals() {
        assertFalse(due(0, DAY, 0))
        assertFalse(due(0, DAY, DAY * 2))
        for (interval in listOf(DAY, DAY * 7)) {
            assertTrue(due(0, DAY, interval))
            assertFalse(due(DAY, DAY - 1, interval))
            assertFalse(due(DAY, DAY + interval - 1, interval))
            assertTrue(due(DAY, DAY + interval, interval))
        }
    }
}
