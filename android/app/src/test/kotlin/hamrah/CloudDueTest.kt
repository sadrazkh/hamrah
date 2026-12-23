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
        assertFalse(create.getJSONObject("payload").has("calendar"))
        val persian = DuePlan("Home", DueKind.RENT, 200, "2026-12-26", 3, false, persian = true)
        assertEquals("persian", scheduleCommand(persian).getJSONObject("payload").get("calendar"))
        assertFalse(scheduleCommand(persian.copy(kind = DueKind.CHECK, count = 1)).getJSONObject("payload").has("calendar"))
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

    @Test fun reviewedOpenNumbersSurviveDateReorderingAndExcludeTerminalRows() {
        fun row(n: Int, day: String) = JSONObject().put("kind","rent").put("state","open").put("title","Home")
            .put("_version","1").put("dueDay",day).put("amount","200").put("number",n).put("total",3).put("planId","a")
        val first = row(1,"2028-05-01").put("_version","2").put("originalDay","2028-01-31")
        val third = row(3,"2028-03-31")
        val db = JSONObject().put("due_slot",JSONObject().put("a",first)
            .put("b",row(2,"2028-02-29").put("state","paid")).put("c",third))
        val dues = db.openDues()
        val due = dues.last()
        assertEquals("2",dueCommand(due,"bank","cat").getString("baseVersion"))
        assertNull(due.deferReview(due.day,false))
        val defer = due.deferReview("2028-05-02",false)!!.first
        assertEquals("2028-05-02",defer.getJSONObject("payload").getString("dueDay"))
        val future = due.futureReview(dues,true)!!.first
        assertEquals("1:2,3:1",future.getJSONObject("payload").getString("reviewed"))
        val receipt = JSONObject().put("entityVersion","3").put("resultIds",JSONArray().put("a").put("c"))
        first.put("state","cancelled").put("_version","3")
        assertFalse(db.matchesDue(future,receipt))
        third.put("state","cancelled").put("_version","2")
        assertTrue(db.matchesDue(future,receipt))
    }
}
