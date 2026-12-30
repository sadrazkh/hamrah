package hamrah

import android.Manifest
import android.app.Application
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ApplicationProvider
import hamrah.speech.*
import hamrah.ui.SpeechPackPanel
import hamrah.ui.VoiceInput
import java.io.ByteArrayInputStream
import java.io.File
import java.time.Duration
import kotlinx.coroutines.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/**
 * Renders the real dialog with a simulated engine and microphone. Compose keeps one frame clock per class loader, and
 * NavigationTest already uses it. The extra package name only gives this class a separate Robolectric sandbox.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "fa-w411dp-h2400dp", instrumentedPackages = ["hamrah.voicedialog"])
class VoiceDialogTest {
    @get:Rule val temp = TemporaryFolder()
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java)
    @After fun close() { controller.close(); scope.cancel() }

    @Volatile private var speech = "پنجاه هزار تومان قهوه خریدم"
    @Volatile private var failure: Throwable? = null
    @Volatile private var microphones = 0

    private val engine = SpeechEngine(Dispatchers.Default.limitedParallelism(1)) {
        object : SpeechModel {
            override fun stream() = object : SpeechStream {
                override fun accept(samples: FloatArray): String { failure?.let { throw it }; return speech.substringBefore(" قهوه") }
                override fun finish() = speech
                override fun close() = Unit
            }
            override fun close() = Unit
        }
    }
    private val silent = object : PackSource {
        override fun open(file: PackFile, offset: Long): PackStream = throw AssertionError("No download was approved")
        override fun cancel() = Unit
    }
    private val access = SpeechAccess({ SpeechSupport.OK }, { packs }, {
        object : Microphone {
            init { microphones++ }
            override fun read(buffer: ShortArray, offset: Int, size: Int): Int { Thread.sleep(5); return minOf(size, 1600) }
            override fun close() { microphones-- }
        }
    })
    private val packs by lazy {
        SpeechPacks(PackStore(File(temp.root, "speech"), packSpec(synthetic)), silent, app.getSharedPreferences("dialog", 0),
            engine, scope, { PackError.NETWORK }, selfTest = { _, _ -> 40 })
    }

    private fun compose(view: View): List<ViewRootForTest> = when (view) {
        is ViewRootForTest -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { compose(view.getChildAt(it)) }
        else -> emptyList()
    }
    private fun nodes(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::nodes)
    private fun visible() = listOfNotNull(controller.get().window.decorView,
        ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }?.window?.decorView)
        .flatMap(::compose).flatMap { nodes(it.semanticsOwner.rootSemanticsNode) }
    private fun SemanticsNode.label() =
        config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()
    private fun labels() = visible().map { it.label() }.filter(String::isNotBlank)

    private fun await(what: String, ready: () -> Boolean) {
        repeat(300) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32))
            if (ready()) return
            Thread.sleep(20)
        }
        throw AssertionError("Missing \"$what\" in ${labels()}")
    }
    private fun see(text: String) = await(text) { labels().any { text in it } }
    private fun press(text: String) {
        await(text) { visible().any { it.label() == text } }
        visible().first { it.label() == text }.config.getOrNull(SemanticsActions.OnClick)!!.action!!.invoke()
    }

    // One activity for the whole walk. Compose holds its frame clock for the lifetime of the process.
    @Test fun installSpeakPreviewAndInsert() {
        shadowOf(app).grantPermissions(Manifest.permission.RECORD_AUDIO)
        var text by mutableStateOf("یادداشت")
        val inserted = mutableListOf<String>()
        var panel by mutableStateOf<PackState?>(null)
        controller.setup().get().setContent {
            MaterialTheme {
                Column {
                    VoiceInput(true, text, true, access) { inserted += it; text = it }
                    panel?.let { SpeechPackPanel(packs, it, true) { } }
                }
            }
        }

        // Nothing is installed and nothing is downloaded by opening the dialog.
        // The Android recognizer of this phone is not offered, because such services rarely know Persian.
        press("گفتار به متن")
        see("مدل Nava Nano با مجوز Apache 2.0")
        assertFalse(labels().any { it == "ضبط" })
        see("pack.invalid")
        press("مجوزها")
        see("Copyright 2026 Nimruz")
        press("مجوزها")
        packs.import { ByteArrayInputStream(zipOf(synthetic.toList())) }
        see("گفتار فارسی")
        await("Record") { labels().any { it == "ضبط" } }

        // Live text, then a preview with digits. The typed text changes only after Insert.
        press("ضبط")
        see("در حال شنیدن")
        see("پنجاه هزار تومان")
        press("تمام شد")
        see("یادداشت ۵۰٬۰۰۰ تومان قهوه خریدم")
        assertEquals("یادداشت", text)
        press("درج در متن")
        assertEquals(listOf("یادداشت ۵۰٬۰۰۰ تومان قهوه خریدم"), inserted)
        assertEquals(0, microphones)

        // Leaving the screen closes the microphone and discards what was heard.
        press("گفتار به متن")
        press("ضبط")
        see("پنجاه هزار تومان")
        controller.pause()
        await("closed microphone") { microphones == 0 }
        controller.resume()
        see("ضبط")
        assertFalse(labels().any { "پنجاه هزار تومان" in it })
        assertEquals(1, inserted.size)

        // Silence is reported, not inserted.
        speech = ""
        press("ضبط")
        press("تمام شد")
        see("گفتاری تشخیص داده نشد")

        // An engine failure turns the feature off and leaves typing.
        failure = UnsatisfiedLinkError("synthetic")
        press("ضبط")
        see("موتور آفلاین روی این گوشی اجرا نشد")
        await("disabled pack") { packs.usable() == null }
        // The Android recognizer takes over, if the phone has one.
        see("ضبط")
        press("لغو")
        assertEquals(1, inserted.size)

        for ((state, expected) in listOf(
            PackState.Missing(400_000, PackError.METERED) to "اینترنت فعلی حجمی است",
            PackState.Missing(0, PackError.SPACE) to "فضای خالی کافی نیست",
            PackState.Working(PackWork.DOWNLOAD, 500_000) to "توقف دریافت",
            PackState.Working(PackWork.TEST, 0) to "در حال آماده‌سازی گفتار فارسی",
            PackState.Installed(Verdict.SLOW, 170) to "حدود ۱۷ ثانیه پردازش",
            PackState.Installed(Verdict.UNTESTED, 0) to "آزمایش دوباره",
            PackState.Installed(Verdict.BROKEN, 0, "UnsatisfiedLinkError: synthetic") to "UnsatisfiedLinkError: synthetic",
        )) {
            panel = state
            see(expected)
        }
    }
}
