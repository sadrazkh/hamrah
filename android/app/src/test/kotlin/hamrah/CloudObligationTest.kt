package hamrah

import hamrah.sync.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CloudObligationTest {
    private val loan = CloudObligation("debt","Loan","borrowing","1","open",3000000,3000000,emptyList())

    @Test fun amountsRequireClearanceAndDistinctExpenseCategories() {
        val payment = obligationPayment(loan,loan.kind,loan.title,"cash",1000000,"clearedCheck",2500,"fee",12000,"interest")
        assertEquals("1",payment.getString("baseVersion"))
        val payload = payment.getJSONObject("payload")
        assertEquals("2500",payload.getString("fee"))
        assertEquals("12000",payload.getString("interest"))
        assertEquals("clearedCheck",payload.getString("method"))
        assertEquals("Asia/Tehran",payload.getString("timeZone"))
        assertThrows(IllegalArgumentException::class.java) {
            obligationPayment(loan,loan.kind,loan.title,"cash",1,"pendingCheck")
        }
        assertThrows(IllegalArgumentException::class.java) {
            obligationPayment(loan,loan.kind,loan.title,"cash",3000001)
        }
        assertThrows(IllegalArgumentException::class.java) {
            obligationPayment(loan,loan.kind,loan.title,"cash",1,"cash",1,"same",2,"same")
        }
        assertThrows(IllegalArgumentException::class.java) {
            obligationPayment(loan,loan.kind,loan.title,"cash",1,"cash",Long.MAX_VALUE,"fee")
        }
        val claim = loan.copy(kind = "receivable")
        assertThrows(IllegalArgumentException::class.java) {
            obligationPayment(claim,claim.kind,claim.title,"cash",1,"cash",1,"fee")
        }
    }

    @Test fun lostReplyRequiresMatchedAllocationAndEntryEvenAfterLaterSettlement() {
        val cmd = obligationPayment(loan,loan.kind,loan.title,"cash",1000000,"cash",2500,"fee",12000,"interest")
        val receipt = JSONObject().put("entityVersion","2")
            .put("resultIds",JSONArray().put("debt").put("entry").put("allocation"))
        val row = JSONObject().put("title","Loan").put("kind","borrowing").put("state","open")
            .put("amount","3000000").put("outstanding","3000000").put("_version","1")
        val replica = JSONObject().put("obligation",JSONObject().put("debt",row))
        assertTrue(replica.matchesObligationWarning(cmd,"cash"))
        assertFalse(replica.matchesObligationWarning(cmd,"other"))
        row.put("_version","3").put("outstanding","0").put("state","settled")
        assertFalse(replica.matchesObligationWarning(cmd,"cash"))
        val entry = JSONObject().put("kind","repay").put("operationId",cmd.getString("operationId"))
        replica.put("entry",JSONObject().put("entry",entry))
        assertFalse(replica.matchesObligation(cmd,receipt))
        val allocation = JSONObject().put("obligationId","debt").put("obligationVersion","2").put("entryId","entry")
            .put("accountId","cash").put("amount","1000000").put("fee","2500").put("interest","12000")
            .put("method","cash").put("action","repay")
        replica.put("obligation_allocation",JSONObject().put("allocation",allocation))
        assertTrue(replica.matchesObligation(cmd,receipt))
        allocation.put("fee","2000")
        assertFalse(replica.matchesObligation(cmd,receipt))
        val current = replica.obligations().single()
        val reversal = current.reverse(current.history.single())
        assertEquals("3",reversal.getString("baseVersion"))
        assertEquals(1,reversal.getJSONObject("payload").length())
        val original = current.history.single()
        val undone = original.copy(entry = "undo",action = "reversal",reverses = original.entry)
        assertFalse(current.copy(history = listOf(original,undone)).reversible(original))
    }

    @Test fun warningMustMatchDirectionAndOpenReceiptNeedsDedicatedAccount() {
        val cmd = obligationPayment(null,"receivable","Loan","cash",2000000)
        val id = cmd.getString("entityId")
        assertTrue(cmd.isNull("baseVersion"))
        val replica = JSONObject()
        assertTrue(replica.matchesObligationWarning(cmd,"cash"))
        assertFalse(replica.matchesObligationWarning(cmd,"different"))
        assertFalse(replica.matchesObligationWarning(obligationPayment(null,"borrowing","Loan","cash",2000000),"cash"))
        val receipt = JSONObject().put("entityVersion","1")
            .put("resultIds",JSONArray().put(id).put("entry").put("allocation"))
        val row = JSONObject().put("kind","receivable").put("_version","1").put("principalAccountId","claim")
        replica.put("obligation",JSONObject().put(id,row))
        replica.put("entry",JSONObject().put("entry",JSONObject().put("kind","lend")
            .put("operationId",cmd.getString("operationId"))))
        replica.put("obligation_allocation",JSONObject().put("allocation",JSONObject()
            .put("obligationId",id).put("obligationVersion","1").put("entryId","entry")
            .put("accountId","cash").put("amount","2000000").put("fee","0").put("interest","0")
            .put("method","cash").put("action","lend")))
        assertFalse(replica.matchesObligation(cmd,receipt))
        receipt.getJSONArray("resultIds").put("claim")
        assertTrue(replica.matchesObligation(cmd,receipt))
    }
}
