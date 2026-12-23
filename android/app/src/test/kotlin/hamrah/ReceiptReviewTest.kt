package hamrah

import hamrah.ui.preview.ReceiptReviewModel
import hamrah.ui.preview.ReceiptReviewModel.Event
import hamrah.ui.preview.ReceiptReviewModel.Field
import hamrah.ui.preview.ReceiptReviewModel.Locale
import hamrah.ui.preview.ReceiptReviewModel.Value
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReceiptReviewTest {
    private val samples = mapOf(
        Field.AMOUNT to Value("۴۳۰۰", false),
        Field.UNIT to Value("", true),
        Field.DATE to Value("1405/08/12", false),
        Field.MERCHANT to Value("نمونه", true),
    )

    private fun initial(locale: Locale = Locale.PERSIAN) =
        ReceiptReviewModel.State(locale, siblings = listOf("another-draft"), generation = 1)

    private fun opened() = initial().apply(Event.Received(1, samples))

    @Test fun directionAndConfirmationArePresentationState() {
        assertTrue(Locale.PERSIAN.rtl)
        assertFalse(Locale.ENGLISH.rtl)
        assertFalse(initial().canConfirm)
        assertFalse(opened().canConfirm)
        assertNull(opened().confirmPreview())
    }

    @Test fun correctionKeepsOtherFieldsAndSiblingDrafts() {
        val original = opened()
        val corrected = original.apply(Event.Correct(1, Field.MERCHANT, "نمونهٔ تازه"))
        assertEquals(original.fields - Field.MERCHANT, corrected.fields - Field.MERCHANT)
        assertEquals(original.siblings, corrected.siblings)
        assertEquals(Value("نمونهٔ تازه", false), corrected.fields[Field.MERCHANT])
        assertNull(corrected.apply(Event.Correct(1, Field.UNIT, " ")).confirmPreview())
        val complete = corrected.apply(Event.Correct(1, Field.UNIT, "ریال"))
        assertEquals(complete.fields, complete.confirmPreview()?.fields)
        assertEquals("۴۳۰۰", complete.confirmPreview()?.fields?.get(Field.AMOUNT)?.text)
        assertEquals(original.siblings, complete.siblings)
    }

    @Test fun cancelRetryAndExpiryInvalidateLateResultsAndCorrections() {
        val review = opened()
        for (event in listOf(Event.Cancel(1), Event.Retry(1), Event.Expire(1))) {
            val after = review.apply(event)
            assertTrue(after.fields.isEmpty())
            assertEquals(review.siblings, after.siblings)
            assertEquals(after, after.apply(Event.Received(1, samples)))
            assertEquals(after, after.apply(Event.Correct(1, Field.UNIT, "ریال")))
            assertNull(after.confirmPreview())
        }
        val retry = review.apply(Event.Retry(1))
        assertEquals(samples, retry.apply(Event.Received(retry.generation, samples)).fields)
        assertEquals(review, review.apply(Event.Received(1, emptyMap())))
    }
}
