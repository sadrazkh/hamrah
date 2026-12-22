package hamrah.ui.account

import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import hamrah.composition.AccountModel
import hamrah.finance.UnitOfMoney
import hamrah.preview.TodaySummaryPreview
import hamrah.sync.*
import hamrah.ui.Block
import hamrah.ui.Mint
import hamrah.ui.assistantPresentation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant

@Composable
internal fun ConnectedToday(vm: AccountModel, session: CloudState, fa: Boolean) {
    val presentation = assistantPresentation("${session.origin}/${session.ownerId}/${session.workspaceId}")
    if (presentation.hideOverview) return
    fun t(p: String, e: String) = if (fa) p else e
    val owner = LocalLifecycleOwner.current
    var day by remember { mutableStateOf(workspaceDay()) }
    LaunchedEffect(owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                val now = Instant.now()
                day = workspaceDay(now)
                val midnight = day.plusDays(1).atStartOfDay(workspaceZone).toInstant()
                delay(Duration.between(now, midnight).toMillis().coerceIn(1, 60_000))
            }
        }
    }
    val key = session.todayKey(day) ?: return
    var expanded by remember(key.session, key.owner, key.workspace, key.origin) { mutableStateOf(false) }
    var retry by remember(key) { mutableIntStateOf(0) }
    var complete by remember(key) { mutableStateOf<TodaySummaryPreview.Snapshot?>(null) }
    var failed by remember(key) { mutableStateOf(false) }
    var denied by remember(key) { mutableStateOf(false) }
    val offline = vm.deferWrites
    val pending = session.edits.isNotEmpty() || session.taskPending || session.finance.pending
    TextButton(onClick = { expanded = !expanded }) {
        Text(t("خلاصهٔ امروز در حساب ابری", "Cloud Today summary"))
    }
    if (!expanded) return
    LaunchedEffect(owner, key, offline, retry) {
        if (offline) return@LaunchedEffect
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (workspaceDay() != key.day) return@repeatOnLifecycle
            failed = false
            denied = false
            try {
                val fresh = vm.connectedToday(key)
                if (vm.state?.todayKey(workspaceDay()) == key) complete = fresh
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed = true
                val code = (e as? CloudError)?.code
                denied = code in setOf("access.denied", "access.forbidden")
                if (denied || code == "read.stale_cursor") complete = null
            }
        }
    }
    Block(Mint) {
        Text(t("تهران · دورهٔ دیروز و امروز", "Tehran · Period covers yesterday and today"))
        if (pending) Text(t("فقط اطلاعات ثبت‌شدهٔ سرور، بدون تغییرات در صف.",
            "Committed server data only. Queued changes are excluded."))
        val view = TodaySummaryPreview.display(complete?.copy(offline = offline), fa, UnitOfMoney.TOMAN)
        if (view != null) {
            view.indicators.forEach { Text(it) }
            if (offline || failed) Text(t("آخرین خلاصهٔ کامل، ممکن است قدیمی باشد.",
                "Last complete summary. It may be out of date."))
            view.rows.forEach { Text("${it.label} · ${it.value}") }
        } else when {
            denied -> Text(t("دوباره وارد حساب شوید.", "Sign in again."))
            offline -> Text(t("آفلاین · خلاصهٔ کاملی برای این روز در دسترس نیست.",
                "Offline · No complete summary for this day."))
            failed -> Text(t("خلاصه کامل نشد. حساب را تازه کنید.", "Summary incomplete. Refresh your account."))
            else -> {
                LinearProgressIndicator()
                Text(t("در حال دریافت همهٔ صفحه‌ها…", "Loading all pages…"))
            }
        }
        if (!offline && !denied) TextButton(enabled = !vm.busy, onClick = { retry++ }) {
            Text(t("دریافت دوبارهٔ خلاصه", "Reload summary"))
        }
    }
}
