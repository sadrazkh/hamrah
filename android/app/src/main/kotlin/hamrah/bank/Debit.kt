package hamrah.bank

import hamrah.assistant.Capture
import hamrah.finance.MoneyResult
import hamrah.finance.UnitOfMoney
import hamrah.finance.asciiDigits
import hamrah.finance.parseAmount
import hamrah.storage.Home
import java.time.ZonedDateTime

private const val amount = """([0-9][0-9,٬]*)\s*(ریال|تومان|تومن|irr|rials?|tomans?)"""
private const val action = """(?:برداشت(?: از حساب| از کارت)?|خرید(?: اینترنتی| آنلاین| با کارت| فروشگاهی| از پایانه فروش)?|debit|purchase|withdrawal)"""
private const val balanceLabel = """(?:(?:مانده|موجودی)(?: حساب| قابل برداشت)?|balance)"""
private val delimiter = Regex("""[\r\n؛;|]+|[ \t]+(?=$balanceLabel\s*:?\s*[0-9])""")
private const val creditAction = """(?:واریز(?: به حساب)?|credit|deposit)"""
private val credit = Regex("""$creditAction(?:\s+(?:به\s+)?مبلغ)?\s*:?\s*$amount""")
private val halted = listOf("رمز", "پویا", "ناموفق", "برگشت", "otp", "انتقال", "transfer",
    "کد تایید", "کد تأیید", "لغو", "خطا", "معکوس", "reversal", "failed", "verification code")
private val emptySegment = Regex("""(?:^|[؛;|])[ \t]*(?:[؛;|]|$)""")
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

internal sealed interface BankNotice {
    data class Debit(val irr: Long) : BankNotice
    data object Credit : BankNotice
    data object BalanceOnly : BankNotice
}

/** Classify supported notices without returning account, balance, credit amount or raw text. */
internal fun classifyBankNotice(text: String): BankNotice? {
    if (text.length !in 1..1024) return null
    val normalized = asciiDigits(text).replace('ي', 'ی').replace('ك', 'ک').lowercase().trim()
    if (halted.any { it in normalized } || emptySegment.containsMatchIn(normalized)) return null
    var notice: BankNotice? = null
    val seen = mutableSetOf<Regex>()
    val fields = delimiter.split(normalized).map { it.trim() }.filter { it.isNotEmpty() }.iterator()
    while (fields.hasNext()) {
        val line = fields.next()
        val field = extraFields.firstOrNull { it.matches(line) }
        if (field != null) {
            if (!seen.add(field) || "واریز" in line || "credit" in line) return null
            if (field == balance && readIrr(balance.matchEntire(line), allowZero = true) == null) return null
            continue
        }
        if (notice != null) return null
        val creditMatch = credit.matchEntire(line)
        if (creditMatch != null) {
            if (readIrr(creditMatch) == null) return null
            notice = BankNotice.Credit
            continue
        }
        // A detached amount is valid only immediately after its matching debit label.
        val match = if (splitLabel.matches(line) && fields.hasNext()) {
            val next = fields.next()
            if (next.startsWith("مبلغ خرید") && !line.startsWith("خرید") ||
                next.startsWith("مبلغ برداشت") && !line.startsWith("برداشت")) return null
            splitAmount.matchEntire(next)
        } else debit.matchEntire(line)
        notice = BankNotice.Debit(readIrr(match) ?: return null)
    }
    return notice ?: if (balance in seen) BankNotice.BalanceOnly else null
}

private fun readIrr(match: MatchResult?, allowZero: Boolean = false): Long? {
    val (digits, label) = match?.destructured ?: return null
    if (allowZero && digits.all { it == '0' }) return 0
    val unit = when (label) {
        "تومان", "تومن", "toman", "tomans" -> UnitOfMoney.TOMAN
        else -> UnitOfMoney.RIAL
    }
    return (parseAmount(digits, unit) as? MoneyResult.Valid)?.irr
}

/** Only an unambiguous debit can enter the existing purchase review. */
internal fun debitAmount(text: String): Long? = (classifyBankNotice(text) as? BankNotice.Debit)?.irr

internal const val BANK_PURCHASE_ACCOUNT = "bank"

internal data class EqualDebitMatches(val purchases: Int, val drafts: Int) {
    val found get() = purchases > 0 || drafts > 0
}

internal fun equalDebitMatches(home: Home, amount: Long) = EqualDebitMatches(
    purchases = home.purchases.count { it.amountIrr == amount },
    drafts = home.drafts.count { it.capture.expenseOpen && it.capture.amount == amount },
)

internal fun paymentDraft(amount: Long, now: ZonedDateTime, fa: Boolean): Capture {
    require(amount > 0)
    val title = if (fa) "خرید بانکی" else "Bank purchase"
    val day = now.toLocalDate().toString()
    return Capture(
        text = title, capturedAt = now.toOffsetDateTime().toString(), zone = now.zone.id,
        businessDate = day, expenseOpen = true, expenseTitle = title, suggestedNumber = "",
        amount = amount, wallet = BANK_PURCHASE_ACCOUNT, taskOpen = false, taskTitle = "", dueDate = day, dueTime = ""
    )
}
