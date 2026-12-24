package hamrah

import hamrah.storage.GuestStore
import hamrah.storage.SavedExpense
import hamrah.storage.amendment

/** Changes only the amount, as the first release did. */
internal suspend fun GuestStore.correct(previous: SavedExpense, amount: Long, version: Long, acknowledged: Boolean) =
    correct(previous, previous.amendment.copy(amountIrr = amount), mapOf(previous.wallet to version), acknowledged)
