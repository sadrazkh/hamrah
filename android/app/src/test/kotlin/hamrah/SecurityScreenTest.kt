package hamrah

import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import hamrah.composition.AccountModel
import hamrah.storage.GuestDb
import hamrah.storage.Home
import hamrah.sync.CloudClient
import hamrah.ui.account.CloudScreen
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import java.time.Duration
import java.util.Locale
import java.util.UUID

/** Opens every password, code, device and recovery panel in both languages with one synthetic account. */
@RunWith(RobolectricTestRunner::class)
// Compose binds its frame clock to the first activity of a class loader. NavigationTest uses the default one,
// so this otherwise empty package name gives this class its own.
@Config(sdk = [35], qualifiers = "w411dp-h2400dp", instrumentedPackages = ["hamrah.securityscreen"])
class SecurityScreenTest {
    /** Same language rule as the real activity: dialogs read the activity, so it owns the locale. */
    class Screen : ComponentActivity() {
        override fun attachBaseContext(base: Context) = super.attachBaseContext(
            base.createConfigurationContext(Configuration().apply { setLocale(Locale.forLanguageTag(language)) }))
        override fun onCreate(savedInstanceState: Bundle?) {
            super.onCreate(savedInstanceState)
            state = savedInstanceState
            setContent {
                MaterialTheme { Column { CloudScreen(model, Home(emptyList(), emptyList(), emptyList(), emptyList()), language == "fa") } }
            }
        }
    }

    companion object {
        private lateinit var model: AccountModel
        private var language = "fa"
        private var state: Bundle? = null
    }

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), GuestDb::class.java).build()
    private val server = SecurityServer()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val controller by lazy { Robolectric.buildActivity(Screen::class.java) }

    @After fun close() {
        controller.close()
        scope.cancel()
        db.close()
    }

    private fun compose(view: View): List<ViewRootForTest> = when (view) {
        is ViewRootForTest -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { compose(view.getChildAt(it)) }
        else -> emptyList()
    }

    private fun nodes(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::nodes)
    private fun dialog() = ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }

    /** An open dialog covers the screen, so only its nodes count. */
    private fun visible() = compose((dialog()?.window ?: controller.get().window).decorView)
        .flatMap { nodes(it.semanticsOwner.rootSemanticsNode) }

    private fun SemanticsNode.label() =
        config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()

    private fun text(id: Int) = controller.get().getString(id)

    private fun <T : Any> await(what: String, find: () -> T?): T {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32))
            find()?.let { return it }
            Thread.sleep(25)
        }
        throw AssertionError("Missing $what in ${visible().map { it.label() }.filter(String::isNotBlank)}")
    }

    /** A field merges its label with its hint, so look for the text inside the node. */
    private fun see(id: Int) = await(text(id)) { visible().firstOrNull { text(id) in it.label() } }
    private fun gone(id: Int) = await("no " + text(id)) { visible().none { it.label() == text(id) }.takeIf { it } }

    private fun press(id: Int) {
        val label = text(id)
        await("enabled button $label") {
            visible().lastOrNull { it.label() == label && SemanticsActions.OnClick in it.config &&
                SemanticsProperties.Disabled !in it.config }
        }.config[SemanticsActions.OnClick].action!!.invoke()
    }

    private fun type(id: Int, value: String) {
        await("field ${text(id)}") {
            visible().firstOrNull { node ->
                SemanticsActions.SetText in node.config && nodes(node).any { text(id) in it.label() }
            }
        }.config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(value))
    }

    private fun secure() {
        val flags = await("dialog") { dialog()?.window }.attributes.flags
        assertNotEquals("Secrets need a secure window", 0, flags and WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun walk() {
        // Sign up. The offer appears once and blocks nothing.
        press(R.string.cloud_register)
        see(R.string.cloud_recovery_hint)
        type(R.string.cloud_origin, "https://example.invalid")
        type(R.string.cloud_username, "Test_User9")
        type(R.string.cloud_password, server.password)
        press(R.string.cloud_register)
        see(R.string.security_offer)
        see(R.string.cloud_refresh)
        press(R.string.security_later)
        gone(R.string.security_offer)

        // A refused password keeps the account on screen.
        val fresh = UUID.randomUUID().toString()
        press(R.string.security_password)
        secure()
        type(R.string.security_current, "wrong password entered")
        type(R.string.security_new, fresh)
        type(R.string.security_repeat, "$fresh?")
        see(R.string.security_mismatch)
        type(R.string.security_repeat, fresh)
        press(R.string.security_password)
        see(R.string.security_wrong)
        type(R.string.security_current, fresh)
        see(R.string.security_same)
        type(R.string.security_current, server.password)
        press(R.string.security_password)
        see(R.string.security_changed)
        see(R.string.security_code_none)
        assertEquals(fresh, server.password)

        // The new code is visible once, reaches the clipboard only on request and never the saved bundle.
        press(R.string.security_code_create)
        secure()
        type(R.string.security_current, fresh)
        press(R.string.security_code_create)
        val code = await("code") { server.code?.takeIf { made -> visible().any { it.label() == made } } }
        val clipboard = controller.get().getSystemService(ClipboardManager::class.java)
        assertNotEquals(code, clipboard.primaryClip?.getItemAt(0)?.text?.toString())
        press(R.string.security_copy)
        see(R.string.security_copied)
        assertEquals(code, clipboard.primaryClip!!.getItemAt(0).text.toString())
        assertTrue(clipboard.primaryClipDescription!!.extras.getBoolean("android.content.extra.IS_SENSITIVE"))
        dialog()!!.onBackPressed()
        assertNotNull(await("code after back") { visible().firstOrNull { it.label() == code } })
        val bundle = Bundle()
        controller.saveInstanceState(bundle)
        assertFalse(bundle.toString().contains(code) || server.saved!!.contains(code))
        press(R.string.security_saved)
        await("closed dialog") { (dialog() == null).takeIf { it } }
        see(R.string.security_code_replace)

        // Replacing warns about the old code.
        press(R.string.security_code_replace)
        see(R.string.security_code_replace_hint)
        press(R.string.cancel)
        await("closed dialog") { (dialog() == null).takeIf { it } }

        server.devices = server.devices + server.phone
        press(R.string.security_devices)
        see(R.string.security_android)
        see(R.string.security_here)
        press(R.string.cloud_logout)
        see(R.string.security_device_question)
        press(R.string.cloud_logout)
        gone(R.string.security_web)
        press(R.string.back)
        await("closed dialog") { (dialog() == null).takeIf { it } }

        // Recover without a session, then return to sign-in with the username.
        press(R.string.cloud_logout)
        see(R.string.security_forgot)
        type(R.string.cloud_origin, "https://example.invalid")
        press(R.string.security_forgot)
        secure()
        val last = UUID.randomUUID().toString()
        type(R.string.cloud_username, "Test_User9")
        type(R.string.security_code, "2222-2222-2222-2222-2222-2222-2222")
        type(R.string.security_new, last)
        type(R.string.security_repeat, last)
        press(R.string.security_recover)
        see(R.string.security_recover_denied)
        type(R.string.security_code, code)
        press(R.string.security_recover)
        see(R.string.security_recovered)
        assertEquals(last, server.password)
        await("username") {
            visible().firstOrNull { it.config.getOrNull(SemanticsProperties.EditableText)?.text == "Test_User9" }
        }
        type(R.string.cloud_password, last)
        press(R.string.cloud_sign_in)
        see(R.string.security_offer)
        press(R.string.cloud_logout)
        see(R.string.security_forgot)
    }

    // Keep one activity for the whole walk. Compose holds its frame clock for the lifetime of the process.
    @Test fun everyPanelWorksInBothLanguages() {
        language = "fa"
        model = AccountModel(ApplicationProvider.getApplicationContext(), db, scope, CloudClient(db, server, server))
        controller.setup()
        walk()
        language = "en"
        server.devices = listOf(server.devices.first(), server.phone)
        controller.recreate()
        assertEquals("Forgot password", text(R.string.security_forgot))
        walk()

        // An older server keeps its device list and hides the rest.
        server.older = true
        type(R.string.cloud_origin, "https://example.invalid")
        type(R.string.cloud_handle, "Test_User9")
        type(R.string.cloud_password, server.password)
        press(R.string.cloud_sign_in)
        see(R.string.security_devices)
        assertTrue(visible().none { it.label() in setOf(text(R.string.security_password), text(R.string.security_offer)) })
    }
}
