package hamrah.protection

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*

internal class DeviceGate(private val host: ComponentActivity) {
    var enabled by mutableStateOf(host.lockEnabled)
        private set
    var required by mutableStateOf(enabled)
        private set
    var prompting by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    private var stoppedAt: Long? = null
    private var cancellation: CancellationSignal? = null
    private var target: Boolean? = null
    private val credential = host.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        finish(it.resultCode == Activity.RESULT_OK)
    }

    init { if (enabled) secure(true) }
    private fun secure(on: Boolean) {
        if (on) host.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else host.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    fun stop() { if (enabled) stoppedAt = SystemClock.elapsedRealtime() }
    fun start() {
        val elapsed = stoppedAt?.let { SystemClock.elapsedRealtime() - it }
        if (enabled && elapsed != null && elapsed >= 60000) required = true
        stoppedAt = null
    }
    fun shut() { if (enabled) required = true }
    fun destroy() { cancellation?.cancel() }

    @Suppress("UseKtx") // Enabling the lock depends on the result of commit().
    private fun finish(ok: Boolean) {
        if (!prompting) return
        prompting = false
        failed = !ok
        cancellation = null
        if (!ok) return
        target?.let {
            if (!host.control.edit().putBoolean("lock",it).commit()) {
                failed = true
                return
            }
            enabled = it
            secure(it)
        }
        required = false
        stoppedAt = null
    }

    @Suppress("DEPRECATION")
    fun authenticate(title: String, setting: Boolean? = null) {
        if (prompting) return
        target = setting
        failed = false
        prompting = true
        try {
            val guard = requireNotNull(host.getSystemService(KeyguardManager::class.java))
            if (!guard.isDeviceSecure) return finish(false)
            if (Build.VERSION.SDK_INT >= 30) {
                val signal = CancellationSignal()
                cancellation = signal
                BiometricPrompt.Builder(host).setTitle(title)
                    .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
                    .build().authenticate(signal, host.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) = finish(true)
                        override fun onAuthenticationError(code: Int, message: CharSequence?) = finish(false)
                    })
            } else {
                val intent = guard.createConfirmDeviceCredentialIntent(title,null) ?: return finish(false)
                credential.launch(intent)
            }
        } catch (_: RuntimeException) { finish(false) }
    }
}

internal val LocalGate = staticCompositionLocalOf<DeviceGate?> { null }
