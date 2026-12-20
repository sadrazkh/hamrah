package hamrah.assistant

import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.asciiDigits
import hamrah.finance.parseAmount
import java.time.ZonedDateTime

data class Capture(
    val text: String,
    val capturedAt: String,
    val zone: String,
    val businessDate: String,
    val expenseOpen: Boolean,
    val expenseTitle: String,
    val suggestedNumber: String,
    val amount: Long?,
    val wallet: String = "wallet",
    val category: String = "other",
    val taskOpen: Boolean,
    val taskTitle: String,
    val dueDate: String,
    val dueTime: String,
)

enum class InputKind { AUTO, EXPENSE, TASK }

private val separator = Regex("""(?:[،؛;\n]+|[.,]\s+|\s+(?:و|and)\s+(?=پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|tomorrow|call|تماس|ساعت))""", RegexOption.IGNORE_CASE)
private val spending = Regex("""(?:خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:paid|spent|bought|tomans?|rials?)\b)""", RegexOption.IGNORE_CASE)
private val planning = Regex("""(?:فردا|تماس|ساعت|زنگ|یادآوری|انجام|\b(?:tomorrow|call|remind|task)\b)""", RegexOption.IGNORE_CASE)
private val food = Regex("ناهار|غذا|شام|خوراک|lunch|dinner|food", RegexOption.IGNORE_CASE)
private val transport = Regex("تاکسی|اسنپ|بنزین|taxi|fuel", RegexOption.IGNORE_CASE)
private val bank = Regex("کارت|بانک|bank|card", RegexOption.IGNORE_CASE)
private val amountPattern = Regex(
    """(?<![-0-9.,٫٬/])[0-9][0-9,٬]*(?:\s*(?:هزار|میلیون|thousand|million|k))?(?:\s*(?:تومان|تومن|ریال|tomans?|rials?))?(?![0-9.,٫٬/])""",
    RegexOption.IGNORE_CASE
)
private val clockPattern = Regex("""(?:ساعت\s*|\bat\s+)([0-9]{1,2})(?::([0-9]{2}))?(?![0-9:])\s*(am|pm|صبح|عصر|شب)?""", RegexOption.IGNORE_CASE)
private val futureAction = Regex("""پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b""", RegexOption.IGNORE_CASE)
private val completed = Regex("""دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b""", RegexOption.IGNORE_CASE)
private val days = Regex("""پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b|فردا|امروز|\b(?:today|tomorrow)\b""", RegexOption.IGNORE_CASE)
private val later = Regex("""پس[ ‌]*فردا|\b(?:the\s+)?day\s+after\s+tomorrow\b""", RegexOption.IGNORE_CASE)
private val tomorrow = Regex("""(?:فردا|\btomorrow\b)""", RegexOption.IGNORE_CASE)

private fun clock(raw: String): String {
    val parsed = clockPattern.find(raw) ?: return ""
    val (hour, minute, suffix) = parsed.destructured
    var h = hour.toInt()
    val m = minute.toIntOrNull() ?: 0
    if (m > 59 || h > 23) return ""
    if (suffix.isNotEmpty()) {
        if (h !in 1..12) return ""
        h %= 12
        if (suffix.lowercase() in listOf("pm", "عصر", "شب")) h += 12
    }
    return h.toString().padStart(2, '0') + ":" + m.toString().padStart(2, '0')
}

fun suggest(text: String, now: ZonedDateTime, kind: InputKind = InputKind.AUTO): Capture {
    require(text.isNotBlank() && text.length <= 2000)
    val raw = asciiDigits(text.trim()).replace('ي', 'ی').replace('ك', 'ک')
    val parts = separator.split(raw).map { it.trim() }.filter { it.isNotBlank() }
    val expense = when (kind) {
        InputKind.EXPENSE -> raw
        InputKind.TASK -> null
        InputKind.AUTO -> parts.firstOrNull { spending.containsMatchIn(it) && !futureAction.containsMatchIn(it) }
    }
    val task = when (kind) {
        InputKind.EXPENSE -> null
        InputKind.TASK -> raw
        InputKind.AUTO -> parts.firstOrNull { it != expense && (futureAction.containsMatchIn(it) || planning.containsMatchIn(it)) }
    }
    val manual = kind == InputKind.AUTO && (parts.size != listOfNotNull(expense, task).size || parts.any {
        days.findAll(it).take(2).count() > 1 ||
            if (futureAction.containsMatchIn(it)) completed.containsMatchIn(it)
            else spending.containsMatchIn(it) && planning.containsMatchIn(it)
    })
    val unsafe = Regex("""[-−]\s*[0-9]|[0-9][.٫:][0-9]""")
    val money = expense?.takeUnless { unsafe.containsMatchIn(it) }
        ?.let { amountPattern.findAll(it.trimEnd('.')).singleOrNull()?.value }?.lowercase().orEmpty()
    val digits = money.takeWhile { it.isDigit() || it == ',' || it == '٬' }
    val unit = when {
        "تومان" in money || "تومن" in money || "toman" in money -> UnitOfMoney.TOMAN
        "ریال" in money || "rial" in money -> UnitOfMoney.RIAL
        else -> null
    }
    val scale = when {
        "هزار" in money || "thousand" in money || "k" in money -> 1000L
        "میلیون" in money || "million" in money -> 1000000L
        else -> 1L
    }
    val amount = (parseAmount(digits, unit, scale) as? MoneyResult.Valid)?.irr
    val isCoffee = expense?.let { "قهوه" in it || "coffee" in it.lowercase() } == true
    val title = when {
        expense == null -> ""
        "قهوه" in expense -> "خرید قهوه"
        "coffee" in expense.lowercase() -> "Coffee"
        else -> expense.take(120)
    }
    val planText = task.orEmpty()
    val time = clock(planText)
    var taskTitle = tomorrow.replace(later.replace(planText, " "), " ")
    if (time.isNotEmpty()) taskTitle = clockPattern.replace(taskTitle, " ")
    taskTitle = taskTitle.replace(Regex("""امروز|\btoday\b|remind me to""", RegexOption.IGNORE_CASE), "")
        .trim(' ', '.', '،').replace(Regex("""\s+"""), " ")
        .replace(Regex("""^با (.+?) (?:تماس بگیرم|زنگ بزنم)$"""), "تماس با $1")
        .ifBlank { planText }.take(240)
    val day = now.toLocalDate()
    return Capture(
        text = text, capturedAt = now.toOffsetDateTime().toString(), zone = now.zone.id,
        businessDate = day.toString(), expenseOpen = expense != null && !manual, expenseTitle = title,
        suggestedNumber = if (scale == 1L) digits else "", amount = amount,
        wallet = if (bank.containsMatchIn(expense.orEmpty())) "bank" else "wallet",
        category = when {
            isCoffee || food.containsMatchIn(expense.orEmpty()) -> "food"
            transport.containsMatchIn(expense.orEmpty()) -> "transport"
            else -> "other"
        },
        taskOpen = task != null && !manual, taskTitle = taskTitle,
        dueDate = (if (later.containsMatchIn(planText)) day.plusDays(2) else if (tomorrow.containsMatchIn(planText)) day.plusDays(1) else day).toString(),
        dueTime = time
    )
}
