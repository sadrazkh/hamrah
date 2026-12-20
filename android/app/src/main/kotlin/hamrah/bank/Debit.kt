package hamrah.bank

import hamrah.assistant.Capture
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.asciiDigits
import hamrah.finance.parseAmount
import hamrah.storage.Home
import java.time.ZonedDateTime

private const val amount = """([0-9][0-9,٬]*)\s*(ریال|تومان|تومن|irr|rials?|tomans?)"""
private val debit = Regex("""(?:برداشت(?: از حساب)?|خرید(?: اینترنتی| با کارت| فروشگاهی)?|debit|purchase)(?:\s+(?:به\s+)?مبلغ)?\s*:?\s*$amount""")
private val balance = Regex("""(?:(?:مانده|موجودی)(?: حساب| قابل برداشت)?|balance)\s*:?\s*$amount""")
private val metadata = Regex("""(?:شماره )?(?:کارت|حساب|پیگیری|card|account|ref)\s*:?\s*[0-9*.-]{1,24}""")
private val stamp = Regex("""(?:تاریخ\s*:?\s*)?(?:[0-9]{2}|[0-9]{4})/[0-9]{2}/[0-9]{2} (?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?""")

/** Allow only a single supported debit. Never return the input or infer a unit. */
internal fun debitAmount(text: String): Long? {
    if (text.length !in 1..1024) return null
    val normalized = asciiDigits(text).replace('ي','ی').replace('ك','ک').lowercase()
    if (listOf("رمز","واریز","پویا","ناموفق","برگشت","otp","credit","انتقال","کد تایید","کد تأیید","لغو","خطا","معکوس").any { it in normalized }) return null
    var result: Long? = null
    for (line in normalized.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }) {
        if (balance.matches(line) || metadata.matches(line) || stamp.matches(line) ||
            line.matches(Regex("""بانک [آ-ی ]{1,32}"""))) continue
        if (result != null) return null
        val (digits, label) = debit.matchEntire(line)?.destructured ?: return null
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
