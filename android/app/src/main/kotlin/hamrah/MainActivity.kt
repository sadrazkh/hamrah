package hamrah

import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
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

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { GuestApp() }
    }
}

@Composable
private fun GuestApp(model: GuestModel = viewModel()) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val fa = model.persian
    val local = remember(configuration, fa) {
        Configuration(configuration).apply { setLocale(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH) }
    }
    val translated = remember(context, local) { context.createConfigurationContext(local) }
    CompositionLocalProvider(
        LocalContext provides translated,
        LocalConfiguration provides local,
        LocalLayoutDirection provides if (fa) LayoutDirection.Rtl else LayoutDirection.Ltr
    ) {
        HamrahApp(model)
    }
}
