package hamrah

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.activity.compose.LocalActivity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.lifecycle.viewmodel.compose.viewModel
import hamrah.composition.GuestModel
import hamrah.ui.HamrahApp
import java.util.Locale
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import hamrah.protection.*
import androidx.compose.material3.*
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

class MainActivity : ComponentActivity() {
    private lateinit var gate: DeviceGate

    // Dialogs and result requests read the activity itself, so the whole activity uses the chosen language.
    override fun attachBaseContext(base: Context) {
        val fa = base.getSharedPreferences("preferences", 0).getBoolean("fa", true)
        super.attachBaseContext(base.createConfigurationContext(Configuration().apply {
            fontScale = 0f
            setLocale(appLocale(fa))
        }))
    }

    override fun onStart() { super.onStart(); gate.start() }
    override fun onStop() { gate.stop(); super.onStop() }
    override fun onDestroy() { gate.destroy(); super.onDestroy() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        gate = DeviceGate(this)
        setContent {
            CompositionLocalProvider(LocalGate provides gate) {
                if (!gate.required) GuestApp() else MaterialTheme {
                    val fa = getSharedPreferences("preferences",0).getBoolean("fa",true)
                    val title = if (fa) "باز کردن همراه" else "Unlock Hamrah"
                    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(32.dp), verticalArrangement = Arrangement.Center) {
                        Button(enabled = !gate.prompting, onClick = { gate.authenticate(title) }) { Text(title) }
                        if (gate.failed) Text(if (fa) "قفل دستگاه را بررسی کنید و دوباره تلاش کنید."
                            else "Check your device lock and try again.")
                    }
                }
            }
        }
    }
}

private fun appLocale(fa: Boolean): Locale = if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH

@Composable
private fun GuestApp(model: GuestModel = viewModel()) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val fa = model.persian
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(model,owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (isActive) {
                try {
                    withContext(Dispatchers.IO) { context.applicationContext.backupIfDue(model.backupDb, foreground = true) }
                } catch (e: CancellationException) { throw e } catch (_: Exception) { /* deferred until next check */ }
                delay(900000)
            }
        }
    }
    // Drafts and open sections live in the model and saved state, so they survive this restart.
    LaunchedEffect(activity, fa) {
        if (activity != null && activity.resources.configuration.locales[0] != appLocale(fa)) activity.recreate()
    }
    CompositionLocalProvider(LocalLayoutDirection provides if (fa) LayoutDirection.Rtl else LayoutDirection.Ltr) {
        HamrahApp(model)
    }
}
