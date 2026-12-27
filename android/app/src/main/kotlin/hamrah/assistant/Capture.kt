package hamrah.assistant

import androidx.room.ColumnInfo
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.parseAmount
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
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
// A bank as the receiver means a transfer between own accounts. Bank names that are also first names are left out.
private const val BANK = """(?:(?:حساب|کارت|بانک)\s+)?(?:ملت|ملی|صادرات|تجارت|سپه|پاسارگاد|پارسیان|رفاه|مسکن|کشاورزی|آینده|رسالت|اقتصاد|کارآفرین|گردشگری|ویپاد|باجه|بلو(?:[\s\u200c]*بانک)?)"""
private val moved = words(listOf(
    """به\s+$BANK\s(?:[\s\S]*\s)?(?:زدم|زدیم)|(?:زدم|زدیم)\s+به\s+$BANK""",
    """واریز\S*|انتقال\S*|حواله\S*|برداشت\S*|کارت[\s\u200c]*به[\s\u200c]*کارت|به\s+(?:حساب|کارت)\S*""",
    """وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|گرفت|فرستاد)\S*|فروخت\S*|برگشت\S*|اومد|آمد|ریخت(?:ن|ند)?|(?:اجاره|کرایه|خسارت)\S*\s+(?:[\s\S]*\s)?(?:گرفتم|گرفتیم)""",
    """می[\s\u200c]*(?:ده|دهد|دن|دهند|گیرم|گیریم|رسه|رسد)""",
    """داد(?:ی|ید|ند|ن)?|پرداخت\s+کرد(?:ن|ند)?|(?:تومان|تومن|ریال|پول)\s+(?:(?:را|رو)\s+|(?:به|برای|از)\s+\S+\s+)?(?:گرفت|فرستاد|رسید|ریخت)\S*""",
    """(?:got|get|was|were|been)\s+paid|paid\s+(?:me|us)|received|earned|refund(?:ed)?|deposit(?:ed)?|sold|income""",
    """transfer(?:red)?|withdrew|wired|sent|saved|loans?|borrowed|lent|owed?|debt|repaid|gave\s+(?:me|us)|got\s+[0-9][\s\S]*\s+from""",
).joinToString("|"))
private val income = words("""حقوق(?:م|ت|ش|مان|مون)?|دستمزد\S*|پاداش\S*|عیدی\S*|یارانه\S*|سود(?:م|ش|مون|مان)?|درآمد\S*|مستمری\S*|دریافت\S*|salary|wages?|bonus""")
// Money that has arrived. A completed verb is required, so a plan, a habit or a condition never becomes income.
private const val WAGE = "(?:حقوق|دستمزد|پاداش|عیدی|یارانه|مستمری|سود|درآمد|جایزه|فروش)"
private const val MY = """\u200c?(?:ا?م|مو|مان|مون|مونو)"""
// An unclear amount stays in words, so "twenty or thirty thousand toman" must count as money too.
private const val SUM = """[0-9][0-9,]*(?:\s*(?:هزار|میلیون))?(?:\s*(?:تومان|تومن|ریال))?|\S+\s+(?:تومان|تومن|ریال)"""
private const val COUNTED = "(?:$SUM|پول)"
private const val WIRED = """(?:واریز|حواله|پرداخت|انتقال|کارت[\s\u200c]*به[\s\u200c]*کارت)\s+(?:کرد(?:ن|ند)?|شد)"""
private val wages = words("$WAGE(?:$MY)?|salary|wages?|bonus")
private val landed = words("""گرفتم|گرفتیم|رسید|اومد|آمد|نشست|شد|داشتم|داشتیم|(?:was|were|got)\s+(?:paid|deposited)|came|arrived|received|got""")
private val toMe = words("""$WAGE$MY|بهم|بهمون|بهمان|به\s+(?:من|ما)|(?:به|تو|توی|در|رو|روی)\s+(?:حساب|کارت)(?:$MY|\s+(?:من|ما))""")
private val given = words("(?:داد|ریخت|فرستاد|زد)(?:ن|ند)?|رسید|اومد|آمد|نشست|$WIRED")
private val forMe = words("""برا(?:م|مون|مان)|واس(?:م|مون)|(?:برای|واسه)\s+(?:من|ما)""")
private val poured = words("""ریخت(?:ن|ند)?|(?:$COUNTED\s+(?:(?:را|رو)\s+)?(?:برا(?:م|مون|مان)\s+)?)فرستاد(?:ن|ند)?|$WIRED""")
/** Somebody else deposited or returned money and names no receiver. The person who writes this received it. */
private val unaddressed = words("""(?:واریز|حواله)\s+کرد(?:ن|ند)?|واریز\s+شد|ریخت(?:ن|ند)?|پس\s+داد(?:ن|ند)?|نشست""")
private val receiver = words("""(?:به|برای|واسه)\s+\S+|(?:تو|توی|رو|روی)\s+(?:حساب|کارت)\S*|(?:برا|به|واس)(?:ش|شون|شان|ت|تون|تان)""")
private val billed = words("""(?:قسط|قبض|شهریه|اجاره|کرایه|شارژ|مالیات|بیمه|قیمت|نرخ|دلار|یورو|سکه|طلا|بورس|سهام)\S*""")
/** "My boss gave 5 million" names a payer and an amount and nothing else, so the writer received it. */
private val gave = Regex("""^(\S+(?:\s+\S+){0,2})\s+(?:$SUM)\s+(?:(?:را|رو)\s+)?(?:داد|پرداخت\s+کرد)(?:ن|ند)?[.!]?$""")
/** An object, a question, a bank or somebody's place before the amount changes who paid whom. */
private val notPayer = words("""را|رو|کی|چی|چه|کدوم|کدام|بانک\S*|من|ما|خودم|خودمون|جای|جام|بجای|عوض""")
/** Card to card holds the words "to card", so it is read as a deposit before the receiver is looked for. */
private val cardToCard = Regex("""کارت[\s\u200c]*به[\s\u200c]*کارت""")
// "He paid what he owed me" is money received. "He gave me a loan" is not.
private val claim = words("""طلب(?:م|مون|مان)\S*(?:\s+\S+){0,8}\s+داد(?:ن|ند)?|(?:قرض|بدهی)(?:م|ش|مون|مان|شون|شان)\S*(?:\s+\S+){0,8}\s+داد(?:ن|ند)?|""" +
    """(?:قرض|بدهی)(?:و|\s+(?:را|رو))?\s+پس\s+داد(?:ن|ند)?|(?:paid|gave)\s+(?:me|us)\s+back""")
/** Money that the person sent to somebody else. A transfer to an own account is not an expense. */
private val sent = words("""(?:ریخت|فرستاد|(?:واریز|حواله)\s+کرد|انتقال\s+داد)(?:م|یم)|(?:حساب|کارت)\s[\s\S]*\sزد(?:م|یم)""")
private val owned = words("""به\s+$BANK|(?:برای|واسه|به)\s+(?:خود|صندوق|بانک|کیف|سپرده|سرمایه)\S*|(?:حساب|کارت)(?:م|مون|مان|ها\S*)|""" +
    """(?:حساب|کارت)\s+(?:\S*(?:م|مون|مان)|دیگ\S*|بانک\S*|خود\S*|سپرده\S*|پس\S*|واریز|حواله|پول|[0-9]\S*)""")
private val lent = words("""وام\S*|قرض\S*|بدهی\S*|طلب\S*|نسیه|امانت\S*|پس[\s\u200c]*انداز\S*|پس\s+(?:داد|فرستاد)\S*|اگه|اگر|وقتی|ماهانه|ماهیانه""")
/** Such a clause changes the meaning of the clauses beside it. */
private val condition = words("اگه|اگر|وقتی|if|when|once|unless")
private val received = words(listOf(
    """فروخت(?:م|یم)|sold""", """برا(?:م|مون|مان)\s(?:[\s\S]*\s)?$WIRED""",
    """دریافت\s+کرد(?:م|یم)|درآورد(?:م|یم)|(?:کار|سود)\s+کرد(?:م|یم)""",
    """پول(?:م|مو|مون|مونو|مان)\s+(?:(?:را|رو)\s+)?داد(?:ن|ند)?|""" +
        """(?:حقوق|دستمزد|پاداش|عیدی|یارانه)(?:\s+این\s+ماه)?\s+(?:را|رو)\s+(?:داد|ریخت|واریز\s+کرد)(?:ن|ند)?""",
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
    """وام\S*|قرض\S*|بدهی\S*|طلب(?:م|ش|مان|مون)?|نسیه|پس[\s\u200c]*انداز\S*|پس\s+(?:داد(?:م|یم)|(?:گرفت|فرستاد)\S*)|برداشت\S*""",
    """عابر\S*|خودپرداز|از\s+(?:بانک|حساب|کارت)\S*|تخفیف\S*|هزینه\S*|خرج\S*|خرید(?:م|یم|ن|ند)?|(?:داد|پرداخت\s+کرد)(?:م|یم)""",
    """ضرر\S*|جریمه\S*|اگه|اگر|وقتی|ماهانه|ماهیانه|loans?|borrowed|lent|owed?|debt|repaid|back|refund(?:ed)?|discount""",
    """spent|bought|(?:i|and|then)\s+paid|if|when|once|monthly""",
).joinToString("|"))
private val question = Regex("[?؟]")
private val happened = words("کردم|کردیم|زدم|زدیم|رفتم|رفتیم|گرفتم|گرفتیم|دیدم|دیدیم|داشتم|داشتیم|بودم|بودیم|خوردم|خوردیم|گفتم|گفتیم|" +
    "called|met|had|went|spoke|talked")

private fun deposits(text: String) = text.replace(cardToCard, "واریز")

private fun isIncome(source: String, w: When): Boolean {
    val owed = claim.containsMatchIn(source)
    val text = claim.replace(source, " ")
    if (listOf(notIncome, negated, intention, futureAction, planning, question).any { it.containsMatchIn(text) }) return false
    val priced = cash.containsMatchIn(source)
    if (owed || priced && forMe.containsMatchIn(text) && poured.containsMatchIn(text)) return true
    val plain = deposits(text)
    if (priced && !receiver.containsMatchIn(plain) && !billed.containsMatchIn(plain)) {
        if (unaddressed.containsMatchIn(plain)) return true
        val payer = gave.find(without(plain, w.days))?.groupValues?.get(1)
        if (payer != null && !notPayer.containsMatchIn(payer) && !forMe.containsMatchIn(plain)) return true
    }
    val wage = wages.containsMatchIn(text)
    return received.containsMatchIn(without(text, w.days).trim()) && (priced || !needsAmount.containsMatchIn(text)) ||
        wage && landed.containsMatchIn(text) ||
        toMe.containsMatchIn(text) && given.containsMatchIn(text) && (priced || wage)
}

private val fromMine = words("""از\s+(?:حساب|کارت)(?:م|مون|مان)""")
private fun isSent(source: String): Boolean {
    val text = deposits(source).replace(fromMine, " ")
    return cash.containsMatchIn(text) && sent.containsMatchIn(text) && receiver.containsMatchIn(text) &&
        listOf(owned, lent, negated, intention, futureAction, planning, question).none { it.containsMatchIn(text) }
}

/** Null means that the clause is unclear or cannot be represented. Never fall back to an expense. */
private fun classify(text: String, w: When): InputKind? {
    if (isIncome(text, w)) return InputKind.INCOME
    if (isSent(text)) return InputKind.EXPENSE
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
    val dated = w.after != null || w.refs.any { it !is DayRef.Offset || it.days > 0 || it.days == 0L && it.night }
    if (!planned && !planning.containsMatchIn(text) && !dated) return null
    return InputKind.TASK.takeUnless { w.vague && w.refs.isEmpty() }
}

private class Part(val source: String, val text: String, val date: When, val kind: InputKind?, val day: LocalDate?) {
    val money get() = kind == InputKind.EXPENSE || kind == InputKind.INCOME
    val clear get() = kind != null && day != null
    val priced = cash.containsMatchIn(text)
}

/** The clauses of [text], each with its original wording. */
private fun parts(text: String, now: ZonedDateTime, kind: InputKind): List<Part> {
    val source = text.trim()
    val raw = normalize(source)
    val cuts = if (kind == InputKind.AUTO) separator.findAll(raw).map { it.range }.toList() else emptyList()
    val starts = listOf(0) + cuts.map { it.last + 1 }
    return starts.zip(cuts.map { it.first } + raw.length).map { (from, to) -> source.substring(from, to).trim() }
        .filter { it.isNotBlank() }.map { piece ->
            val clause = normalize(spokenNumbers(piece, true))
            val date = readWhen(clause)
            val found = if (kind == InputKind.AUTO) classify(clause, date) else kind
            val money = found == InputKind.EXPENSE || found == InputKind.INCOME
            val day = if (money) resolveDay(date, now.toLocalDate(), true) else resolveTaskDay(date, now.toLocalDate(), now.toLocalTime())
            if (money || day == null || date.after == null) return@map Part(piece, clause, date, found, day)
            val due = now.plusMinutes(date.after)
            Part(piece, clause, date.copy(time = ClockTime(due.toLocalTime().withSecond(0).withNano(0), false)), found, due.toLocalDate())
        }
}

/** An unclear clause that can change the meaning of its neighbors. */
private val Part.scopes get() = !clear &&
    (condition.containsMatchIn(text) || date.unreadable && text.split(Regex("""\s+""")).size < 4)

/** The clauses that a draft covers. An unclear clause never drops a clear one beside it. */
private fun covered(parts: List<Part>): List<Part> {
    val unread = parts.filter { !it.clear }
    if (unread.any { it.scopes }) return emptyList()
    // A draft holds one money item and one task. Two of a kind need review, and so does "fruit" beside "200 thousand".
    val money = parts.filter { it.clear && it.money }.singleOrNull()
        ?.takeUnless { unread.any(Part::priced) && amountPattern.findAll(without(it.text, it.date.days).trimEnd('.')).count() != 1 }
    return listOfNotNull(money, parts.filter { it.clear && !it.money }.singleOrNull())
}

/** The clauses that automatic reading leaves out of a draft. Empty if the person chose the type instead. */
fun unreadParts(c: Capture): List<String> {
    if (c.text.isBlank() || c.text.length > 2000) return emptyList()
    val all = parts(c.text, OffsetDateTime.parse(c.capturedAt).atZoneSameInstant(ZoneId.of(c.zone)), InputKind.AUTO)
    val used = covered(all)
    return if (c.expenseOpen && used.none { it.money } || c.taskOpen && used.all { it.money }) emptyList()
        else (all - used.toSet()).map { it.source }
}

/** An empty businessDate or dueDate means the person must choose the day before saving. */
fun suggest(text: String, now: ZonedDateTime, kind: InputKind = InputKind.AUTO): Capture {
    require(text.isNotBlank() && text.length <= 2000)
    val today = now.toLocalDate()
    val parts = parts(text, now, kind).let { if (kind == InputKind.AUTO) covered(it) else it }
    val spend = parts.firstOrNull { it.money }
    val income = spend?.kind == InputKind.INCOME
    val plan = parts.firstOrNull { it.kind == InputKind.TASK }
    val expense = spend?.text
    val priced = spend?.let { without(it.text, it.date.days) }
    val unsafe = Regex("""[-−]\s*[0-9]|[0-9][.٫:][0-9]""")
    val money = priced?.takeUnless { unsafe.containsMatchIn(it) }
        ?.let { amountPattern.findAll(it.trimEnd('.')).singleOrNull()?.value }?.lowercase().orEmpty()
    val digits = money.takeWhile { it.isDigit() || it == ',' }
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
    // People leave out "thousand". Below 1,000 tomans the review asks which amount was meant.
    val amount = (parseAmount(digits, unit, scale) as? MoneyResult.Valid)?.irr
        ?.takeUnless { unit == UnitOfMoney.TOMAN && scale == 1L && it < 10_000 }
    val number = digits.replace(",", "").toLongOrNull()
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
        expenseOpen = expense != null, expenseTitle = title,
        suggestedNumber = if (scale == 1L) digits else if (unit == null && number != null && number < 1_000_000_000) "${number * scale}" else "", amount = amount,
        wallet = if (bank.containsMatchIn(expense.orEmpty()) || income && deposited.containsMatchIn(expense.orEmpty())) "bank" else "wallet",
        category = when {
            income -> "other"
            isCoffee || food.containsMatchIn(expense.orEmpty()) -> "food"
            transport.containsMatchIn(expense.orEmpty()) -> "transport"
            else -> "other"
        },
        taskOpen = plan != null, taskTitle = taskTitle,
        dueDate = if (plan == null) today.toString() else plan.day?.toString().orEmpty(),
        dueTime = plan?.date?.time?.time?.toString().orEmpty(),
        income = income,
    )
}

/**
 * An income read from a message, before it is entered in the cloud ledger. Nothing here has been sent or saved.
 * [choices] is what an unclear amount can mean, in rials. [rest] holds the other clauses in their own words.
 */
data class IncomeOffer(
    val message: String, val title: String, val day: String, val irr: Long?,
    val choices: List<Long>, val rest: List<String>,
)

/**
 * The first income in [message]. The connected assistant uses it, because the server does not draft income.
 * A condition can change the meaning of its neighbor, so that message is not read.
 */
fun incomeOffer(message: String, now: ZonedDateTime): IncomeOffer? {
    if (message.isBlank() || message.length > 2000) return null
    val parts = parts(message, now, InputKind.AUTO)
    val part = parts.firstOrNull { it.clear && it.kind == InputKind.INCOME } ?: return null
    if (parts.any { it.scopes }) return null
    val read = suggest(part.source, now, InputKind.INCOME)
    fun irr(scale: Long) = (parseAmount(read.suggestedNumber, UnitOfMoney.TOMAN, scale) as? MoneyResult.Valid)?.irr
    val number = irr(1)
    // "80" often means 80 thousand. A number that already reaches a million does not. The guest review does the same.
    val choices = if (read.amount != null || number == null) emptyList()
        else listOfNotNull(irr(1000)?.takeIf { number < 10_000_000 }, number)
    return IncomeOffer(message, read.expenseTitle, read.businessDate, read.amount, choices, (parts - part).map { it.source })
}
