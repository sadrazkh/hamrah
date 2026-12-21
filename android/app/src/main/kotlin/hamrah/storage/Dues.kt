package hamrah.storage

import androidx.room.Entity
import androidx.room.PrimaryKey
import java.time.LocalDate
import java.time.ZoneId

enum class DueKind { INSTALLMENT, CHECK, RENT }

data class DuePlan(
    val title: String, val kind: DueKind, val amountIrr: Long,
    val first: String, val count: Int, val skip: Boolean,
) {
    fun days(): List<String> {
        if (title.isBlank() || title.length > 100 || amountIrr <= 0 ||
            count !in 1..120 || (kind == DueKind.CHECK && count != 1)) return emptyList()
        val anchor = runCatching { LocalDate.parse(first) }.getOrNull() ?: return emptyList()
        if (anchor.year !in 1900..2200) return emptyList()
        val dates = mutableListOf<String>()
        var offset = 0L
        while (dates.size < count) {
            val day = anchor.plusMonths(offset++)
            if (day.year > 2200) return emptyList()
            if (!skip || day.dayOfMonth == anchor.dayOfMonth) dates.add(day.toString())
        }
        return dates
    }
}

@Entity(tableName = "due_slot")
data class DueSlot(
    @PrimaryKey val id: String, val planId: String, val title: String, val kind: DueKind, val amountIrr: Long,
    val day: String, val number: Int, val total: Int, val paymentId: String? = null,
    @androidx.room.ColumnInfo(defaultValue = "0") val cancelled: Boolean = false,
)

internal fun paymentDay(): String = LocalDate.now(ZoneId.of("Asia/Tehran")).toString()
