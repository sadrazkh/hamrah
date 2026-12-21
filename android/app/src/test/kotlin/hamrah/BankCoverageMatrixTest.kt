package hamrah

import hamrah.bank.BankNotice
import hamrah.bank.classifyBankNotice
import org.junit.Assert.*
import org.junit.Test

class BankCoverageMatrixTest {
    private enum class NoticeKind { DEBIT, CREDIT, BALANCE, REJECTED }
    private data class Example(val text: String, val expected: NoticeKind)
    private data class Template(val label: String, val examples: List<Example>)
    private data class Counts(
        val trueDebits: Int = 0,
        val falseDebits: Int = 0,
        val trueNonDebits: Int = 0,
        val missedDebits: Int = 0,
    ) {
        val noFalseDebit get() = falseDebits == 0

        fun record(expected: Boolean, classified: Boolean) = when {
            expected && classified -> copy(trueDebits = trueDebits + 1)
            classified -> copy(falseDebits = falseDebits + 1)
            expected -> copy(missedDebits = missedDebits + 1)
            else -> copy(trueNonDebits = trueNonDebits + 1)
        }
    }

    private val templates = listOf(
        Template("Persian multiline", listOf(
            Example("خرید فروشگاهی: ۴٬۳۰۰ ریال\nمانده: ۶٬۹۰۰ ریال", NoticeKind.DEBIT),
            Example("برداشت از کارت\nمبلغ برداشت: ۲۷ تومان", NoticeKind.DEBIT),
            Example("واریز به حساب: ۳۲۰ ریال\nموجودی: ۸۲۰ ریال", NoticeKind.CREDIT),
            Example("مانده قابل برداشت: ۶۴۰ ریال", NoticeKind.BALANCE),
            Example("خرید: ۹۱۰\nمانده: ۳۰۰۰ ریال", NoticeKind.REJECTED),
            Example("خرید: ۹۱۰ ریال\nمانده:", NoticeKind.REJECTED),
        )),
        Template("Latin compact", listOf(
            Example("Withdrawal: 4300 IRR | Balance: 6900 IRR", NoticeKind.DEBIT),
            Example("Purchase: 27 tomans; Balance: 640 rials", NoticeKind.DEBIT),
            Example("Deposit: 320 IRR; Balance: 820 IRR", NoticeKind.CREDIT),
            Example("Balance: 640 IRR", NoticeKind.BALANCE),
            Example("Debit: 910 | Balance: 3000 IRR", NoticeKind.REJECTED),
            Example("Debit: 910 IRR | Balance:", NoticeKind.REJECTED),
        )),
    )

    @Test fun classifiesSyntheticNoticesAndCountsAllFourOutcomesByTemplate() {
        for (template in templates) {
            val observations = template.examples.map { example ->
                example.expected to kind(classifyBankNotice(example.text))
            }
            val counts = matrix(observations)
            assertTrue("False debit in ${template.label}: ${counts.falseDebits}", counts.noFalseDebit)
            assertEquals(template.label, Counts(trueDebits = 2, trueNonDebits = 4), counts)
            assertEquals("Unexpected classification count in ${template.label}", 0,
                observations.count { (expected, actual) -> expected != actual })
        }
    }

    @Test fun oneFalseDebitDisqualifiesTheSyntheticMatrixEvenWithTrueDebits() {
        val counts = matrix(listOf(
            NoticeKind.DEBIT to NoticeKind.DEBIT,
            NoticeKind.CREDIT to NoticeKind.DEBIT,
            NoticeKind.REJECTED to NoticeKind.REJECTED,
            NoticeKind.DEBIT to NoticeKind.REJECTED,
        ))
        assertEquals(Counts(trueDebits = 1, falseDebits = 1, trueNonDebits = 1, missedDebits = 1), counts)
        assertFalse(counts.noFalseDebit)
    }

    private fun matrix(observations: List<Pair<NoticeKind, NoticeKind>>): Counts =
        observations.fold(Counts()) { counts, (expected, classified) ->
            counts.record(expected == NoticeKind.DEBIT, classified == NoticeKind.DEBIT)
        }

    private fun kind(notice: BankNotice?): NoticeKind = when (notice) {
        is BankNotice.Debit -> NoticeKind.DEBIT
        BankNotice.Credit -> NoticeKind.CREDIT
        BankNotice.BalanceOnly -> NoticeKind.BALANCE
        null -> NoticeKind.REJECTED
    }
}
