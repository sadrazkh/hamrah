package hamrah

import hamrah.bank.BankNotice
import hamrah.bank.classifyBankNotice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class BankMutationTest {
    private val separators = listOf("\n", "\r\n", " ; ", "؛", " | ")
    private val digits = listOf("0123456789", "۰۱۲۳۴۵۶۷۸۹", "٠١٢٣٤٥٦٧٨٩")

    private fun String.withDigits(family: String): String =
        map { digit -> if (digit in '0'..'9') family[digit - '0'] else digit }.joinToString("")

    @Test fun keepsWholeRialAmountAcrossSeparatorsAndDigitFamilies() {
        val messages = listOf(
            listOf("Purchase: 4300 IRR", "Balance: 6900 IRR"),
            listOf("خرید فروشگاهی: 4300 ریال", "مانده: 6900 ریال"),
            listOf("خرید فروشگاهی: 430 تومان", "مانده: 6900 ریال"),
        )
        val variants = messages.flatMap { lines ->
            separators.flatMap { separator -> digits.map { lines.joinToString(separator).withDigits(it) } }
        }
        assertEquals(45, variants.size)
        variants.forEachIndexed { index, text ->
            assertEquals("Debit variant $index", BankNotice.Debit(4300), classifyBankNotice(text))
        }
    }

    @Test fun refusesOtpReversalContradictoryUnitsAndDuplicateDebits() {
        val mutations = listOf(
            listOf("Purchase: 4300 IRR", "OTP: 1234"),
            listOf("خرید: 4300 ریال", "رمز پویا: 1234"),
            listOf("Purchase: 4300 IRR", "Reversal: 4300 IRR"),
            listOf("خرید: 4300 ریال", "برگشت: 4300 ریال"),
            listOf("خرید: 4300 ریال تومان"),
            listOf("Purchase: 4300 IRR", "Purchase: 430 tomans"),
            listOf("Purchase: 4300 IRR", "Purchase: 4300 IRR"),
            listOf("Purchase: 4300 IRR", "Purchase: 4301 IRR"),
        )
        val variants = mutations.flatMap { lines ->
            separators.flatMap { separator ->
                digits.flatMap { family ->
                    listOf(lines.joinToString(separator), lines.reversed().joinToString(separator))
                        .distinct().map { it.withDigits(family) }
                }
            }
        }
        assertEquals(210, variants.size)
        variants.forEachIndexed { index, text ->
            assertFalse("Ambiguous variant $index", classifyBankNotice(text) is BankNotice.Debit)
        }
    }
}
