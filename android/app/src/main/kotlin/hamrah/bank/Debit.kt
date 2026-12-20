package hamrah.bank

import hamrah.assistant.Capture
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.asciiDigits
import hamrah.finance.parseAmount
import hamrah.storage.Home
import java.time.ZonedDateTime

private const val amount = """([0-9][0-9,٬]*)\s*(ریال|تومان|تومن|irr|rials?|tomans?)"""
private const val action = """(?:برداشت(?: از حساب| از کارت)?|خرید(?: اینترنتی| با کارت| فروشگاهی| از پایانه فروش)?|debit|purchase)"""
private const val balanceLabel = """(?:(?:مانده|موجودی)(?: حساب| قابل برداشت)?|balance)"""
private val delimiter = Regex("""[\r\n؛;|]+|[ \t]+(?=$balanceLabel\s*:?\s*[0-9])""")
private val debit = Regex("""$action(?:\s+(?:به\s+)?مبلغ)?\s*:?\s*$amount""")
private val splitLabel = Regex("""$action\s*:?""")
private val splitAmount = Regex("""مبلغ(?: خرید| برداشت)?\s*:?\s*$amount""")
private val balance = Regex("""$balanceLabel\s*:?\s*$amount""")
private val bank = Regex("""بانک [آ-ی ]{1,32}""")
private val card = Regex("""(?:شماره )?(?:کارت|card)\s*:?\s*[0-9*.-]{1,24}""")
private val account = Regex("""(?:شماره )?(?:حساب|account)\s*:?\s*[0-9*.-]{1,24}""")
private val reference = Regex("""(?:(?:شماره |کد )?(?:پیگیری|رهگیری)|ref)\s*:?\s*[0-9.-]{1,24}""")
private val stamp = Regex("""(?:تاریخ\s*:?\s*)?(?:[0-9]{2}|[0-9]{4})/[0-9]{2}/[0-9]{2} (?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?""")
private val extraFields = listOf(bank, card, account, reference, stamp, balance)

/** Allow only a single supported debit. Never return the input or infer a unit. */
internal fun debitAmount(text: String): Long? {
    if (text.length !in 1..1024) return null
    val normalized = asciiDigits(text).replace('ي','ی').replace('ك','ک').lowercase()
    if (listOf("رمز","واریز","پویا","ناموفق","برگشت","otp","credit","انتقال","کد تایید","کد تأیید","لغو","خطا","معکوس").any { it in normalized }) return null
    var result: Long? = null
    val seen = mutableSetOf<Regex>()
    val fields = delimiter.split(normalized).map { it.trim() }.filter { it.isNotEmpty() }.iterator()
    while (fields.hasNext()) {
        val line = fields.next()
        val field = extraFields.firstOrNull { it.matches(line) }
        if (field != null) {
            if (!seen.add(field)) return null
            continue
        }
        if (result != null) return null
        // A detached amount is valid only immediately after its matching debit label.
        val match = if (splitLabel.matches(line) && fields.hasNext()) {
            val next = fields.next()
            if (next.startsWith("مبلغ خرید") && !line.startsWith("خرید") ||
                next.startsWith("مبلغ برداشت") && !line.startsWith("برداشت")) return null
            splitAmount.matchEntire(next)
        } else debit.matchEntire(line)
        val (digits, label) = match?.destructured ?: return null
        val unit = when (label) {
            "تومان", "تومن", "toman", "tomans" -> UnitOfMoney.TOMAN
            else -> UnitOfMoney.RIAL
        }
        result = (parseAmount(digits, unit) as? MoneyResult.Valid)?.irr ?: return null
    }
    return result
}

internal fun possibleDuplicate(home: Home, amount: Long) =
    home.purchases.any { it.amountIrr == amount } ||
        home.drafts.any { it.capture.expenseOpen && it.capture.amount == amount }

internal fun paymentDraft(amount: Long, now: ZonedDateTime, fa: Boolean): Capture {
    require(amount > 0)
    val title = if (fa) "خرید بانکی" else "Bank purchase"
    val day = now.toLocalDate().toString()
    return Capture(
        text = title, capturedAt = now.toOffsetDateTime().toString(), zone = now.zone.id,
        businessDate = day, expenseOpen = true, expenseTitle = title, suggestedNumber = "",
        amount = amount, wallet = "bank", taskOpen = false, taskTitle = "", dueDate = day, dueTime = ""
    )
}
