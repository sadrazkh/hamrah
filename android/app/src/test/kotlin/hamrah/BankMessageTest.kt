package hamrah

import hamrah.bank.BankNotice
import hamrah.bank.classifyBankNotice
import hamrah.bank.debitAmount
import hamrah.bank.paymentDraft
import hamrah.bank.equalDebitMatches
import hamrah.bank.EqualDebitMatches
import hamrah.storage.Home
import hamrah.storage.SavedExpense
import hamrah.confirmation.Review
import java.time.ZonedDateTime
import org.junit.Assert.*
import org.junit.Test

class BankMessageTest {
    private data class Template(
        val name: String,
        val debit: List<String>,
        val credit: List<String>,
        val balance: List<String>,
        val rejected: List<String>,
    )

    @Test fun syntheticTemplateMatrix() {
        val templates = listOf(
            Template(
                "persian multiline",
                listOf("بانک نمونه\nخرید آنلاین: ۱۲٬۰۰۰ ریال\nمانده: ۰ ریال",
                    "برداشت از حساب: ۱۲۰۰ تومان\nموجودی حساب: ۱۸۰۰ تومان"),
                listOf("واریز به حساب: ۱۲٬۰۰۰ ریال\nمانده: ۲۴٬۰۰۰ ریال"),
                listOf("بانک نمونه\nموجودی حساب: ۱۲٬۰۰۰ ریال"),
                listOf("خرید ۱۲٬۰۰۰ ریال\nرمز پویا ۱۲۳۴", "انتقال ۱۲٬۰۰۰ ریال",
                    "خرید ۱۲٬۰۰۰\nمانده ۱۸۰۰ ریال", "خرید ۱۲۰۰۰ ریال\nمانده ۱,۲ ریال",
                    "خرید ۱۲۰۰۰ ریال\nمانده ۱۲۰۰۰ ریال\nموجودی ۱۳۰۰۰ ریال",
                    "واریز ۱۲٬۰۰۰ ریال\nبرداشت ۱۲۰۰۰ ریال")
            ),
            Template(
                "latin compact",
                listOf("Withdrawal: 12000 IRR | Balance: 24000 IRR",
                    "Purchase: 1,200 tomans; Account: **0000"),
                listOf("Deposit: 12000 IRR; Balance: 24000 IRR", "Credit: 12000 IRR"),
                listOf("Balance: 12000 IRR", "Account: **0000; Balance: 0 IRR"),
                listOf("OTP: 0000 | Debit: 12000 IRR", "Debit: 12000 IRR | Transfer: 12000 IRR",
                    "Debit: 12000 IRR | Balance:", "Debit: 12000 IRR |",
                    "Debit: 12000 IRR ;; Balance: 24000 IRR", "Deposit: 12000",
                    "Balance: 12000 IRR | Balance: 13000 IRR")
            )
        )
        for (template in templates) {
            for (notice in template.debit) {
                assertEquals(template.name, BankNotice.Debit(12000L), classifyBankNotice(notice))
                assertEquals(template.name, 12000L, debitAmount(notice))
            }
            for (notice in template.credit) {
                assertEquals(template.name, BankNotice.Credit, classifyBankNotice(notice))
                assertNull(template.name, debitAmount(notice))
            }
            for (notice in template.balance) {
                assertEquals(template.name, BankNotice.BalanceOnly, classifyBankNotice(notice))
                assertNull(template.name, debitAmount(notice))
            }
            for (notice in template.rejected) {
                assertNull(template.name, classifyBankNotice(notice))
                assertNull(template.name, debitAmount(notice))
            }
        }
    }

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
        assertEquals(EqualDebitMatches(1, 0), equalDebitMatches(home, amount))
        assertFalse(equalDebitMatches(home, amount + 1).found)
        val withDraft = home.copy(drafts = listOf(Review("a", 1, draft)))
        assertEquals(EqualDebitMatches(1, 1), equalDebitMatches(withDraft, amount))
        assertEquals(EqualDebitMatches(0, 1), equalDebitMatches(withDraft.copy(purchases = emptyList()), amount))
    }
}
