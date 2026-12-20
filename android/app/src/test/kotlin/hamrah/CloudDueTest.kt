package hamrah

import hamrah.sync.*
import hamrah.storage.DueKind
import hamrah.storage.DuePlan
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class CloudDueTest {
    @Test fun commandsAndIndependentEntryIdentity() {
        val create = scheduleCommand(DuePlan("Home", DueKind.RENT, 200, "2028-01-31", 3, true))
        assertEquals("3", create.getJSONObject("payload").get("count"))
        assertEquals("skip", create.getJSONObject("payload").get("missing"))
        assertTrue(create.isNull("baseVersion"))
        val id = create.getString("entityId")
        val row = JSONObject().put("kind","rent").put("state","open").put("title","Home").put("_version","1")
            .put("dueDay","2028-01-31").put("amount","200").put("number",1).put("total",3).put("planId",id)
        val db = JSONObject().put("due_slot",JSONObject().put(id,row))
        val due = db.ledger().dues.single()
        val cancel = dueCommand(due)
        assertEquals(0,cancel.getJSONObject("payload").length())
        val pay = dueCommand(due, "bank", "cat")
        assertEquals("1", pay.getString("baseVersion"))
        assertEquals("200", pay.getJSONObject("payload").getString("amount"))
        val receipt = JSONObject().put("entityVersion","2").put("resultIds",JSONArray().put(id).put("expense"))
        assertFalse(db.matchesDue(pay, receipt))
        row.put("state","paid").put("_version","2").put("paymentId","expense")
        assertFalse(db.matchesDue(pay, receipt))
        db.put("entry",JSONObject().put("expense",JSONObject().put("kind","expense")))
        assertTrue(db.matchesDue(pay,receipt))
        assertFalse(db.matchesDue(cancel,receipt))
        assertTrue(db.ledger().dues.isEmpty())
        row.put("state","cancelled").remove("paymentId")
        assertTrue(db.matchesDue(cancel,receipt))
    }
}
