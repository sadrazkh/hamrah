package hamrah

import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.view.WindowManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.protection.DeviceGate
import hamrah.protection.control
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration
import java.util.concurrent.Executor

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], shadows = [DeviceGateTest.SuccessfulPrompt::class])
class DeviceGateTest {
    /** Replace the system prompt only. The app still checks for a secure device before requesting it. */
    @Implements(BiometricPrompt::class)
    class SuccessfulPrompt {
        @Implementation
        fun authenticate(signal: CancellationSignal, executor: Executor, callback: BiometricPrompt.AuthenticationCallback) {
            check(!signal.isCanceled)
            executor.execute { callback.onAuthenticationSucceeded(null) }
        }
    }

    private fun withGate(enabled: Boolean, checkGate: (DeviceGate, KeyguardManager) -> Unit) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.control.edit().putBoolean("lock", enabled).apply()
        // Inspect the real activity immediately after onCreate, before a frame or a guest DB is needed.
        val controller = Robolectric.buildActivity(MainActivity::class.java).create()
        try {
            val activity = controller.get()
            val gate = MainActivity::class.java.getDeclaredField("gate").apply { isAccessible = true }
                .get(activity) as DeviceGate
            assertEquals(enabled, gate.enabled)
            assertEquals(enabled, gate.required)
            assertEquals(enabled, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
            checkGate(gate, requireNotNull(activity.getSystemService(KeyguardManager::class.java)))
        } finally {
            controller.destroy()
            context.control.edit().remove("lock").apply()
        }
    }

    private fun unlock(gate: DeviceGate, manager: KeyguardManager) {
        shadowOf(manager).setIsDeviceSecure(true)
        gate.authenticate("Test device")
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertFalse(gate.prompting)
        assertFalse(gate.failed)
        assertFalse(gate.required)
    }

    @Test fun disabledAtStartupIgnoresLockNowAndTimeAway() = withGate(false) { gate, _ ->
        gate.shut()
        assertFalse(gate.required)
        gate.stop()
        ShadowSystemClock.advanceBy(Duration.ofMinutes(2))
        gate.start()
        assertFalse(gate.required)
    }

    @Test fun enabledAtStartupWithoutDeviceCredentialStaysLocked() = withGate(true) { gate, manager ->
        shadowOf(manager).setIsDeviceSecure(false)
        gate.authenticate("Test device")
        assertTrue(gate.failed)
        assertFalse(gate.prompting)
        assertTrue(gate.required)
    }

    @Test fun returningAtSixtySecondsRelocksButShorterAbsenceDoesNot() = withGate(true) { gate, manager ->
        unlock(gate, manager)
        gate.stop()
        ShadowSystemClock.advanceBy(Duration.ofMillis(59_999))
        gate.start()
        assertFalse(gate.required)
        gate.stop()
        ShadowSystemClock.advanceBy(Duration.ofMinutes(1))
        gate.start()
        assertTrue(gate.required)
    }

    @Test fun lockNowRequiresNewAuthenticationWithoutLeavingActivity() = withGate(true) { gate, manager ->
        unlock(gate, manager)
        gate.shut()
        assertTrue(gate.required)
        gate.start()
        assertTrue(gate.required)
    }
}
