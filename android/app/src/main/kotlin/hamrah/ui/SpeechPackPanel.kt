package hamrah.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hamrah.speech.*
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun count(value: Number) = NumberFormat.getIntegerInstance(Locale.forLanguageTag("fa-IR")).format(value)
internal fun megabytes(bytes: Long) = count((bytes + 500_000) / 1_000_000) + " مگابایت"

internal fun packError(error: PackError, needed: Long) = when (error) {
    PackError.NETWORK -> "ارتباط قطع شد. بخش دریافت‌شده می‌ماند و می‌توانید ادامه دهید."
    PackError.METERED -> "اینترنت فعلی حجمی است. به وای‌فای وصل شوید یا دریافت با اینترنت همراه را انتخاب کنید."
    PackError.SPACE -> "فضای خالی کافی نیست. حدود ${megabytes(needed + SPACE_RESERVE)} لازم است."
    PackError.CORRUPT -> "فایل با نسخهٔ اصلی یکی نیست و کنار گذاشته شد. دوباره دریافت کنید."
    PackError.ARCHIVE -> "این فایل بستهٔ گفتار نیست. یک فایل zip فقط با همان چهار فایل بسته لازم است."
    PackError.STORAGE -> "ذخیره روی گوشی انجام نشد. فضای خالی را بررسی کنید و دوباره تلاش کنید."
}

internal fun unsupportedSpeech(support: SpeechSupport) = when (support) {
    SpeechSupport.CPU -> "بستهٔ گفتار آفلاین روی این گوشی اجرا نمی‌شود. پردازندهٔ ۶۴ بیتی لازم دارد."
    SpeechSupport.MEMORY -> "بستهٔ گفتار آفلاین روی این گوشی اجرا نمی‌شود. حدود ۳ گیگابایت حافظه لازم دارد."
    SpeechSupport.OK -> null
}

/** Setup of the optional Persian pack. Only Persian text, because the pack only understands Persian. */
@Composable
internal fun SpeechPackPanel(packs: SpeechPacks, state: PackState?, expanded: Boolean, expand: () -> Unit) {
    if (state == null) return
    if (!expanded && state !is PackState.Working) {
        TextButton(onClick = expand) { Text("گفتار آفلاین فارسی (آزمایشی)") }
        return
    }
    val context = LocalContext.current
    var metered by remember { mutableStateOf(false) }
    var removing by remember(state) { mutableStateOf(false) }
    var licence by remember { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) packs.import { checkNotNull(context.contentResolver.openInputStream(uri)) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        HorizontalDivider()
        when (state) {
            is PackState.Missing -> {
                Text("با این بسته، گفتار فارسی بدون اینترنت و فقط روی همین گوشی به متن تبدیل می‌شود. این امکان آزمایشی است.")
                Text("حجم ${megabytes(packs.size)} · از ${packs.host} · مدل Nava Nano با مجوز Apache 2.0", color = Muted, fontSize = 13.sp)
                state.error?.let { Text(packError(it, packs.size - state.saved)) }
                Row(Modifier.fillMaxWidth().toggleable(metered, role = Role.Checkbox) { metered = it },
                    verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = metered, onCheckedChange = null)
                    Text("دریافت با اینترنت همراه", Modifier.padding(8.dp))
                }
                Button(onClick = { packs.download(metered) }, modifier = Modifier.fillMaxWidth()) {
                    Text(if (state.saved == 0L) "دریافت بسته" else "ادامهٔ دریافت از ${megabytes(state.saved)}")
                }
                // Providers disagree about the type of a zip file, so the content decides.
                TextButton(onClick = { runCatching { picker.launch(arrayOf("*/*")) } }) { Text("نصب از فایل zip روی گوشی") }
            }
            is PackState.Working -> {
                Text(when (state.work) {
                    PackWork.DOWNLOAD -> "در حال دریافت… ${megabytes(state.done)} از ${megabytes(packs.size)}"
                    PackWork.IMPORT -> "در حال بررسی فایل…"
                    PackWork.TEST -> "در حال آماده‌سازی گفتار فارسی برای اولین استفاده… چند ثانیه صبر کنید."
                })
                // No animation during the speed test. It would compete with the engine for the processor.
                if (state.work != PackWork.TEST) {
                    LinearProgressIndicator(progress = { state.done.toFloat() / packs.size }, Modifier.fillMaxWidth())
                }
                TextButton(onClick = packs::cancel) { Text(if (state.work == PackWork.DOWNLOAD) "توقف دریافت" else "توقف") }
            }
            is PackState.Installed -> {
                Text(when (state.verdict) {
                    Verdict.GOOD -> "گفتار فارسی روی این گوشی آماده است و همزمان با صحبت متن را می‌نویسد. این امکان آزمایشی است."
                    Verdict.SLOW -> "گفتار فارسی آماده است، ولی این گوشی کند است. برای هر ۱۰ ثانیه گفتار حدود " +
                        "${count((state.percent + 5) / 10)} ثانیه پردازش لازم است و متن دیرتر می‌رسد."
                    Verdict.BROKEN -> "موتور گفتار روی این گوشی اجرا نشد. از تایپ یا تشخیص گفتار خود اندروید استفاده کنید."
                    Verdict.UNTESTED -> "گفتار فارسی پیش از استفاده باید یک بار روی این گوشی آزمایش شود."
                })
                state.detail?.let {
                    Text(it, color = Muted, fontSize = 12.sp, style = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr))
                }
                if (state.verdict == Verdict.BROKEN || state.verdict == Verdict.UNTESTED) {
                    TextButton(onClick = packs::retest) { Text("آزمایش دوباره") }
                }
                if (!packs.builtIn) {
                    if (removing) Text("بسته حذف شود؟ برای استفادهٔ دوباره باید ${megabytes(packs.size)} دریافت کنید.")
                    TextButton(onClick = { if (removing) packs.remove() else removing = true }) {
                        Text(if (removing) "بله، حذف شود" else "حذف بسته")
                    }
                }
            }
        }
        TextButton(onClick = { licence = !licence }) { Text("مجوزها") }
        if (licence) {
            // Over 6,000 lines. Only the visible blocks are laid out, or opening them would freeze a slow phone.
            val blocks by produceState(emptyList<String>()) {
                value = withContext(Dispatchers.IO) {
                    listOf("speech.txt", "onnxruntime.txt").flatMap { name ->
                        context.assets.open("licenses/$name").bufferedReader().useLines { lines ->
                            lines.chunked(40) { it.joinToString("\n") }.toList()
                        }
                    }
                }
            }
            LazyColumn(Modifier.fillMaxWidth().height(320.dp)) {
                items(blocks) {
                    Text(it, fontSize = 11.sp, lineHeight = 15.sp,
                        style = LocalTextStyle.current.copy(textDirection = TextDirection.Ltr))
                }
            }
        }
    }
}
