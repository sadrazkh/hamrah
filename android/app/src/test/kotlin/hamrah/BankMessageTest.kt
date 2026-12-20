package hamrah

import hamrah.bank.debitAmount
import hamrah.bank.paymentDraft
import hamrah.bank.possibleDuplicate
import hamrah.storage.Home
import hamrah.storage.SavedExpense
import hamrah.confirmation.Review
import java.time.ZonedDateTime
import org.junit.Assert.*
import org.junit.Test

class BankMessageTest {
    @Test fun compactDebitAndSplitAmountKeepExplicitScale() {
        assertEquals(125000L, debitAmount("بانک نمونه | خرید از پایانه فروش: ۱۲۵٬۰۰۰ ریال | مانده: ۰ ریال"))
        assertEquals(125000L, debitAmount("برداشت از کارت؛ مبلغ: ۱۲٬۵۰۰ تومان؛ شماره کارت: **۰۰۷۷"))
        assertEquals(125000L, debitAmount("خرید اینترنتی\r\nمبلغ خرید: ۱۲۵۰۰۰ ریال\r\nکد رهگیری: ۱۲۳"))
        assertEquals(125000L, debitAmount("خرید:۱۲۵۰۰۰ریال موجودی: ۹۹۰ ریال"))
        assertEquals(125000L, debitAmount("Debit: 125000 IRR; Account: **0012; Balance: 12 IRR"))
    }

    @Test fun rejectAmbiguousSplitDebitAndRepeatedFields() {
        listOf("برداشت\nمانده: ۱۲ ریال", "مبلغ: ۱۲ ریال", "خرید | مبلغ: ۱۲ | موجودی ۲۰ ریال",
            "خرید؛ مبلغ: ۱۲ ریال؛ مبلغ: ۱۲ ریال", "خرید: ۱۲ ریال؛ برداشت: ۱۲ ریال",
            "خرید\nمانده: ۲۰ ریال\nمبلغ ۱۲ ریال", "خرید\nبرداشت\nمبلغ ۱۲ ریال", "خرید؛ مبلغ برداشت ۱۲ ریال",
            "برداشت از کارت: ۱۲ ریال\nمانده ۵ ریال\nموجودی ۶ ریال",
            "خرید: ۱۲ ریال\nکارت **۱۲\nکارت **۱۳", "خرید ۱۲ ریال | کد ورود: ۲۳۴۵",
            "برداشت: ۱۰ ریال\nبانک نمونه\nبانک نمونه", "خرید؛ مبلغ: ۱ ریال؛ برگشت از خرید"
        ).forEach { assertNull(it, debitAmount(it)) }
    }

    @Test fun syntheticBankTemplates() {
        assertEquals(123000L, debitAmount("بانک نمونه\nبرداشت از حساب: ۱۲۳٬۰۰۰ ریال\nمانده قابل برداشت: ۶۰۰ ریال\n۱۴۰۵/۰۹/۲۹ ۰۷:۵۹"))
        assertEquals(123000L, debitAmount("خرید اینترنتی:۱۲۳۰۰ تومان\nشماره کارت: ۶۰۳۷****۱۱۱۱\nشماره پیگیری ۱۲"))
        assertEquals(123000L, debitAmount("خرید با کارت به مبلغ 123000 ریال\nموجودی حساب: 900 ریال"))
        listOf("خرید اینترنتی ۱۲۰۰۰", "خرید اینترنتی: ۲۰ تومان\nکد تایید ۱۲۳۴",
            "برداشت از حساب: ۱۰ ریال\nبانک نمونه انتقال", "خرید: ۱۰ ریال\nمانده ۱۰ ریال\nواریز ۱۰ ریال").forEach {
            assertNull(debitAmount(it))
        }
    }

    @Test fun debitIgnoresBalanceAndMetadata() {
        assertEquals(2500000L, debitAmount("بانک نمونه\nکارت: **1234\nبرداشت: ۲٬۵۰۰٬۰۰۰ ریال\nمانده: ۸۲۰۰۰۰۰ ریال"))
        assertEquals(2500000L, debitAmount("خرید به مبلغ ٢٥٠,٠٠٠ تومان"))
        assertEquals(2500000L, debitAmount("Debit: 2500000 IRR\r\nBalance: 9000000 IRR"))
    }

    @Test fun rejectAmbiguousAndUnrelated() {
        listOf("واریز ۱۰۰ ریال", "برداشت ۱۰۰ ریال\nرمز پویا ۱۲۳۴", "خرید ۱۲ ریال\nواریز ۱۲ ریال",
            "برداشت -۱۰۰ ریال", "برداشت ۰ تومان", "برداشت ۲,۵ ریال", "برداشت ۱۲۳", "خرید ۱۲ ریال\nبرداشت ۱۲ ریال",
            "خرید ۱ ریال ناموفق", "خرید ۲.۵ تومان", "OTP: 12345\nDebit: 123 IRR",
            "برداشت 922337203685477581 تومان", "مانده ۲۰۰ ریال", "x".repeat(1025)).forEach {
            assertNull(debitAmount(it))
        }
    }

    @Test fun draftContainsOnlyGenericTextAndMatchingDoesNotAssumeDateOrWallet() {
        val now = ZonedDateTime.parse("2026-12-20T08:30:00+03:30[Asia/Tehran]")
        val amount = requireNotNull(debitAmount("کارت **1234\nبرداشت ۲۵۰۰۰۰ تومان"))
        val draft = paymentDraft(amount, now, false)
        assertFalse(draft.toString().contains("1234"))
        assertEquals("bank", draft.wallet)
        assertTrue(draft.expenseOpen && !draft.taskOpen)
        val home = Home(emptyList(), listOf(SavedExpense("1","Lunch","2026-12-18","wallet","food",amount)), emptyList(), emptyList())
        assertTrue(possibleDuplicate(home, amount))
        assertFalse(possibleDuplicate(home, amount + 1))
        assertTrue(possibleDuplicate(home.copy(purchases = emptyList(), drafts = listOf(Review("a",1,draft))),amount))
    }
}
