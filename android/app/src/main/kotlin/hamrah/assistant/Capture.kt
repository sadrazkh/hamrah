package hamrah.assistant

import androidx.room.ColumnInfo
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.parseAmount
import java.time.LocalDate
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
    /** The money item is an income. False for every draft from before income was supported. */
    @ColumnInfo(defaultValue = "0") val income: Boolean = false,
)

enum class InputKind { AUTO, EXPENSE, INCOME, TASK }

// These expressions are repeated in parse.ts and TextParser.cs. The shared phrase fixture covers all three.
private val separator = Regex("""(?:[،؛;\n]+|[.,]\s+|\s+(?:و|and)\s+(?=پس[ \u200c]*فردا|(?:the\s+)?day\s+after\s+tomorrow|فردا|امشب|دیروز|""" +
    """تماس|ساعت|یادم|یادآوری|(?:(?:یک|دو|سه|چهار|چار|پنج)[\s\u200c]*)?شنبه|جمعه|call|remind|tomorrow|tonight|yesterday|""" +
    """(?:on\s+)?(?:sun|mon|tues|wednes|thurs|fri|satur)day))""", RegexOption.IGNORE_CASE)
private val spending = Regex("""(?:خرید|دادم|پرداخت|خرج|تومان|تومن|ریال|\b(?:paid|spent|bought|tomans?|rials?)\b)""", RegexOption.IGNORE_CASE)
private val planning = Regex("""(?:تماس|ساعت|زنگ|یادآوری|انجام|\b(?:call|remind|task)\b)""", RegexOption.IGNORE_CASE)
private val food = Regex("ناهار|غذا|شام|خوراک|lunch|dinner|food", RegexOption.IGNORE_CASE)
private val transport = Regex("تاکسی|اسنپ|بنزین|taxi|fuel", RegexOption.IGNORE_CASE)
private val bank = Regex("کارت|بانک|bank|card", RegexOption.IGNORE_CASE)
private val deposited = Regex("حساب|واریز|account|deposit", RegexOption.IGNORE_CASE)
private val amountPattern = Regex(
    """(?<![-0-9.,٫٬/])[0-9][0-9,٬]*(?:\s*(?:هزار|میلیون|thousand|million|k))?(?:\s*(?:تومان|تومن|ریال|tomans?|rials?))?(?![0-9.,٫٬/])""",
    RegexOption.IGNORE_CASE
)
private val futureAction = Regex("""پرداخت\s*(?:کنم|کنید|کن)|بپردازم|پاس\s*کنم|یاد(?:م\s*بنداز|آوری)|\b(?:pay|remind)\b""", RegexOption.IGNORE_CASE)
private val completed = Regex("""دادم|پرداخت\s*کردم|خریدم|خرج\s*کردم|\b(?:paid|spent|bought)\b""", RegexOption.IGNORE_CASE)
/** With an amount, these announce a future purchase or payment. */
private val intention = words("""باید|می[\s\u200c]*خوا(?:م|هم|یم|هیم)|قراره|بخر(?:م|یم|ید)?|بد(?:م|هم|یم|هیم)|buy|must|should|(?:need|want|going|have)\s+to""")
/** Colloquial completed purchases. Needed only when the day alone does not show the direction. */
private val settled = words("گرفتم|گرفتیم|زدم|زدیم|دادیم|خریدیم|کردیم|شد|cost")
private val negated = words("""(?:ن(?:داد|خرید|کرد|پرداخت|گرفت|ریخت|رسید|فرستاد)|نشد)\S*|didn['’]?t|did\s+not|haven['’]?t|have\s+not|never""")
private val moved = words(listOf(
    """واریز\S*|انتقال\S*|حواله\S*|برداشت\S*|کارت[\s\u200c]*به[\s\u200c]*کارت|به\s+(?:حساب|کارت)\S*""",
    """وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|گرفت|فرستاد)\S*|فروخت\S*|برگشت\S*|اومد|آمد|ریخت(?:ن|ند)?|(?:اجاره|کرایه|خسارت)\S*\s+(?:[\s\S]*\s)?(?:گرفتم|گرفتیم)""",
    """می[\s\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)""",
    """داد(?:ی|ید|ند|ن)?|(?:تومان|تومن|ریال|پول)\s+(?:(?:را|رو)\s+|(?:به|برای|از)\s+\S+\s+)?(?:گرفت|فرستاد|رسید|ریخت)\S*""",
    """(?:got|get|was|were|been)\s+paid|paid\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income""",
    """transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\s+(?:me|us)|got\s+[0-9][\s\S]*\s+from""",
).joinToString("|"))
private val income = words("""حقوق(?:م|ت|ش|مان|مون)?|دستمزد\S*|پاداش\S*|عیدی\S*|یارانه\S*|سود(?:م|ش|مون|مان)?|درآمد\S*|مستمری\S*|دریافت\S*|salary|wages?|bonus""")
// Money that has arrived. A completed verb is required, so a plan, a habit or a condition never becomes income.
private const val WAGE = "(?:حقوق|دستمزد|پاداش|عیدی|یارانه|مستمری|سود|درآمد|جایزه|فروش)"
private const val MY = """\u200c?(?:ا?م|مو|مان|مون|مونو)"""
private const val COUNTED = """(?:[0-9][0-9,]*(?:\s*(?:هزار|میلیون))?(?:\s*(?:تومان|تومن|ریال))?|پول)"""
private const val WIRED = """(?:واریز|حواله|پرداخت|انتقال|کارت[\s\u200c]*به[\s\u200c]*کارت)\s+(?:کرد(?:ن|ند)?|شد)"""
private val wages = words("$WAGE(?:$MY)?|salary|wages?|bonus")
private val landed = words("""گرفتم|گرفتیم|رسید|اومد|آمد|شد|داشتم|داشتیم|(?:was|were|got)\s+(?:paid|deposited)|came|arrived|received|got""")
private val toMe = words("""$WAGE$MY|بهم|بهمون|بهمان|به\s+(?:من|ما)|(?:به|تو|توی|در)\s+(?:حساب|کارت)(?:$MY|\s+(?:من|ما))""")
private val given = words("(?:داد|ریخت|فرستاد|زد)(?:ن|ند)?|رسید|$WIRED")
private val received = words(listOf(
    """فروخت(?:م|یم)|sold""", """برا(?:م|مون|مان)\s(?:[\s\S]*\s)?$WIRED""",
    """دریافت\s+کرد(?:م|یم)|درآورد(?:م|یم)|(?:کار|سود)\s+کرد(?:م|یم)""",
    """پول\S*\s+(?:\S+\s+)?(?:(?:را|رو)\s+)?(?:گرفتم|گرفتیم)|پول\S*\s+(?:\S+\s+)?(?:\S+\s+)?(?:اومد|آمد|رسید)""",
    // "Got 50 thousand from Ali" is money. "Got bread for 50 thousand" is a purchase, so nothing may stand before it.
    """^(?:من\s+)?(?:از\s+\S+\s+$COUNTED|$COUNTED\s+(?:(?:را|رو)\s+)?از\s+\S+|$COUNTED\s+بابت\s[\s\S]*)\s+""" +
        """(?:(?:را|رو|هدیه|کادو|اجاره|کرایه|خسارت)\s+)?(?:گرفتم|گرفتیم|رسید)""",
    """^(?:درآمد(?:م|مون|مان)?|دریافتی|income)[\s:][\s\S]*[0-9]""",
    """(?:got|was|were)\s+paid|paid\s+(?:me|us)|(?:gave|sent)\s+(?:me|us)\s+(?:[0-9][0-9,]*|money)|received\s+from""",
    """(?:received|earned|made)\s+(?:[0-9][0-9,]*|money)|got\s+(?:[0-9][\s\S]*|money)\s+from""",
).joinToString("|"))
/** "I worked" is only about money when an amount stands next to it. */
private val needsAmount = words("""(?:دریافت|کار|سود)\s+کرد(?:م|یم)|درآورد(?:م|یم)|received\s+from""")
private val cash = Regex("[0-9]{3,}|پول|هزار|میلیون|تومان|تومن|ریال")
private val notIncome = words(listOf(
    """وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|گرفت|فرستاد)\S*|برداشت\S*""",
    """عابر\S*|خودپرداز|از\s+(?:بانک|حساب|کارت)\S*|تخفیف\S*|هزینه\S*|خرج\S*|خرید(?:م|یم|ن|ند)?|(?:داد|پرداخت\s+کرد)(?:م|یم)""",
    """ضرر\S*|جریمه\S*|اگه|اگر|وقتی|ماهانه|ماهیانه|loans?|borrowed|lent|owed?|debt|repaid|back|refund(?:ed)?|discount""",
    """spent|bought|(?:i|and|then)\s+paid|if|when|once|monthly""",
).joinToString("|"))
private val question = Regex("[?؟]")
private val happened = words("کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|" +
    "called|met|had|went|spoke|talked")

private fun isIncome(text: String, w: When): Boolean {
    if (listOf(notIncome, negated, intention, futureAction, planning, question).any { it.containsMatchIn(text) }) return false
    val priced = cash.containsMatchIn(text)
    val wage = wages.containsMatchIn(text)
    return received.containsMatchIn(without(text, w.days).trim()) && (priced || !needsAmount.containsMatchIn(text)) ||
        wage && landed.containsMatchIn(text) ||
        toMe.containsMatchIn(text) && given.containsMatchIn(text) && (priced || wage)
}

/** Null means that the clause is unclear or cannot be represented. Never fall back to an expense. */
private fun classify(text: String, w: When): InputKind? {
    if (isIncome(text, w)) return InputKind.INCOME
    val spent = spending.containsMatchIn(text)
    val done = completed.containsMatchIn(text)
    val planned = futureAction.containsMatchIn(text) || spent && intention.containsMatchIn(text)
    if ((spent || planned) && negated.containsMatchIn(text)) return null
    if (spent && !planned) {
        if (planning.containsMatchIn(text) || moved.containsMatchIn(text) || income.containsMatchIn(text) && !done) return null
        // "Friday 200 tomans" can be a plan or a payment. A completed verb settles it.
        val open = w.refs.any { it !is DayRef.Offset || it.days == 0L && it.night }
        return InputKind.EXPENSE.takeUnless { open && !done && !settled.containsMatchIn(text) }
    }
    if (if (planned) done else happened.containsMatchIn(text)) return null
    val dated = w.refs.any { it !is DayRef.Offset || it.days > 0 || it.days == 0L && it.night }
    if (!planned && !planning.containsMatchIn(text) && !dated) return null
    return InputKind.TASK.takeUnless { w.vague && w.refs.isEmpty() }
}

private class Part(val text: String, val date: When, val kind: InputKind?, val day: LocalDate?) {
    val money get() = kind == InputKind.EXPENSE || kind == InputKind.INCOME
}

/** An empty businessDate or dueDate means the person must choose the day before saving. */
fun suggest(text: String, now: ZonedDateTime, kind: InputKind = InputKind.AUTO): Capture {
    require(text.isNotBlank() && text.length <= 2000)
    val raw = normalize(text.trim())
    val today = now.toLocalDate()
    val parts = (if (kind == InputKind.AUTO) separator.split(raw) else listOf(raw)).map { it.trim() }.filter { it.isNotBlank() }.map {
        val date = readWhen(it)
        val found = if (kind == InputKind.AUTO) classify(it, date) else kind
        val money = found == InputKind.EXPENSE || found == InputKind.INCOME
        Part(it, date, found, if (money) resolveDay(date, today, true) else resolveTaskDay(date, today, now.toLocalTime()))
    }
    val spend = parts.firstOrNull { it.money }
    val income = spend?.kind == InputKind.INCOME
    val plan = parts.firstOrNull { it.kind == InputKind.TASK }
    val manual = kind == InputKind.AUTO &&
        (parts.size != listOfNotNull(spend, plan).size || parts.any { it.day == null })
    val expense = spend?.text
    val priced = spend?.let { without(it.text, it.date.days) }
    val unsafe = Regex("""[-−]\s*[0-9]|[0-9][.٫:][0-9]""")
    val money = priced?.takeUnless { unsafe.containsMatchIn(it) }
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
    val isCoffee = !income && expense?.let { "قهوه" in it || "coffee" in it.lowercase() } == true
    val title = when {
        expense == null -> ""
        isCoffee -> if ("قهوه" in expense) "خرید قهوه" else "Coffee"
        // A saved title must not keep saying "yesterday". The day has its own field.
        else -> (priced?.takeIf { spend.day != null }?.ifBlank { null } ?: expense).take(120)
    }
    val planText = plan?.text.orEmpty()
    // Leave unread times, and every day word without a chosen day, visible in the title.
    val taskTitle = (if (plan?.day != null) plan.date.title else planText)
        .replace(Regex("remind me to", RegexOption.IGNORE_CASE), "")
        .trim(' ', '.', '،').replace(Regex("""\s+"""), " ")
        .replace(Regex("""^با (.+?) (?:تماس بگیرم|زنگ بزنم)$"""), "تماس با $1")
        .ifBlank { planText }.take(240)
    return Capture(
        text = text, capturedAt = now.toOffsetDateTime().toString(), zone = now.zone.id,
        businessDate = if (spend == null) today.toString() else spend.day?.toString().orEmpty(),
        expenseOpen = expense != null && !manual, expenseTitle = title,
        suggestedNumber = if (scale == 1L) digits else "", amount = amount,
        wallet = if (bank.containsMatchIn(expense.orEmpty()) || income && deposited.containsMatchIn(expense.orEmpty())) "bank" else "wallet",
        category = when {
            income -> "other"
            isCoffee || food.containsMatchIn(expense.orEmpty()) -> "food"
            transport.containsMatchIn(expense.orEmpty()) -> "transport"
            else -> "other"
        },
        taskOpen = plan != null && !manual, taskTitle = taskTitle,
        dueDate = if (plan == null) today.toString() else plan.day?.toString().orEmpty(),
        dueTime = plan?.date?.time?.time?.toString().orEmpty(),
        income = income,
    )
}
