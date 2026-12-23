package hamrah

import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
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

@Composable
private fun GuestApp(model: GuestModel = viewModel()) {
    val context = LocalContext.current
    // The translated context below no longer leads back to the activity. Resolve its result registry first.
    val results = checkNotNull(LocalActivityResultRegistryOwner.current)
    val configuration = LocalConfiguration.current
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
    val local = remember(configuration, fa) {
        Configuration(configuration).apply { setLocale(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH) }
    }
    val translated = remember(context, local) { context.createConfigurationContext(local) }
    CompositionLocalProvider(
        LocalContext provides translated,
        LocalActivityResultRegistryOwner provides results,
        LocalConfiguration provides local,
        LocalLayoutDirection provides if (fa) LayoutDirection.Rtl else LayoutDirection.Ltr
    ) {
        HamrahApp(model)
    }
}
