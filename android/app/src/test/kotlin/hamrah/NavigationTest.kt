package hamrah

import android.app.Dialog
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import java.time.Duration

/** Render the real activity. A composition failure in any guest section must fail the build. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w411dp-h2400dp")
class NavigationTest {
    private val controller = Robolectric.buildActivity(MainActivity::class.java)

    @After fun close() { controller.close() }

    private fun compose(view: View): List<ViewRootForTest> = when (view) {
        is ViewRootForTest -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { compose(view.getChildAt(it)) }
        else -> emptyList()
    }

    private fun nodes(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::nodes)

    private fun visible(): List<SemanticsNode> {
        val dialog: Dialog? = ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }
        val views = listOfNotNull(controller.get().window.decorView, dialog?.window?.decorView)
        return views.flatMap(::compose).flatMap { nodes(it.semanticsOwner.rootSemanticsNode) }
    }

    private fun SemanticsNode.label() =
        config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()

    /** Room and preferences load off the main thread, so advance frames until the text appears. */
    private fun await(text: String): SemanticsNode {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32))
            visible().firstOrNull { it.label() == text }?.let { return it }
            Thread.sleep(25)
        }
        throw AssertionError("Missing \"$text\" in ${visible().map { it.label() }.filter(String::isNotBlank)}")
    }

    private fun press(text: String) {
        val action = await(text).config.getOrNull(SemanticsActions.OnClick)?.action
        assertNotNull("\"$text\" is not a button", action)
        action!!.invoke()
    }

    /** The label belongs to the text field that contains it. */
    private fun field(label: String): SemanticsNode {
        await(label)
        return visible().first { node ->
            SemanticsActions.SetText in node.config && nodes(node).any { it.label().contains(label) }
        }
    }

    private fun type(label: String, text: String) {
        field(label).config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(text))
    }

    // Keep one activity for the whole walk. Compose holds its frame clock for the lifetime of the process.
    @Test fun everyGuestSectionRenders() {
        controller.setup()
        press("گفتار به متن")
        press("لغو")
        press("کارها")
        await("یادآوری روی همین گوشی")
        press("یادداشت‌ها و ژورنال")
        press("یادداشت جدید")
        type("عنوان نوشته", "متن ناتمام")
        press("خریدها")
        // These panels register file and permission requests as soon as they are composed.
        await("پشتیبان و بازیابی")
        await("حریم خصوصی و زمان‌بندی")
        press("ابری")
        await("ساخت حساب")
        // Leaving the tab must not lose an unfinished note.
        press("کارها")
        assertEquals("متن ناتمام", field("عنوان نوشته").config.getOrNull(SemanticsProperties.EditableText)?.text)
        press("انصراف")
        press("دور ریختن نوشته")
        press("یادداشت جدید")

        press("English")
        // A language change restarts the activity, so dialogs follow the chosen language too.
        controller.recreate()
        assertEquals("en", controller.get().resources.configuration.locales[0].language)
        await("New note")
        press("Today")
        press("Voice input")
        press("Cancel")
        press("Purchases")
        await("Backup and restore")
    }
}
