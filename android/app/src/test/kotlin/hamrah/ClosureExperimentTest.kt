package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.sync.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ClosureExperimentTest {
    private val secret="unit-test-credential"
    private val origin="https://127.0.0.1:4333"

    @Test fun possessionIsRequiredAndSingleUse() {
        val proof=ClosureProof()
        assertTrue(validSavedCode(proof.code))
        assertFalse(proof.check(ClosureProof().code))
        assertThrows(IllegalArgumentException::class.java){proof.close(secret)}
        assertTrue(proof.check(proof.code))
        assertTrue(proof.close(secret).getBoolean("confirm"))
        assertThrows(IllegalArgumentException::class.java){proof.close(secret)}
        assertFalse(testOrigin("https://127.0.0.1.example.org"))
        assertFalse(cancellationBody("test@example.invalid",secret,proof.code).has("username"))
    }

    @Test fun oneAttemptFencesTheSessionEvenWhenReplyIsLost() {
        val db=Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(),GuestDb::class.java).build()
        try {
            runBlocking {
                val local=GuestStore(db).home()
                for (lost in listOf(false,true)) {
                    val session=JSONObject().put("sessionId","cycle").put("origin",origin).put("email","owner")
                        .put("userId","owner").put("workspace","space").put("accessToken","access")
                        .put("refreshToken","refresh").put("expiresAt","2099-01-01T00:00:00Z")
                        .put("accessExpiresAt","2099-01-01T00:00:00Z")
                    var saved=JSONObject().put("session",session).toString()
                    val proof=ClosureProof().also { it.check(it.code) }
                    val storage=object:CloudStorage{
                        override fun read()=saved
                        override fun write(data:String){
                            assertFalse(data.contains(proof.code)||data.contains(secret))
                            saved=data
                        }
                    }
                    var enabled=false
                    var attempts=0
                    var cancelled=false
                    val client=CloudClient(db,storage,CloudTransport { _,path,body,bearer ->
                        when(path){
                            "/v1/capabilities" -> JSONObject().put("experimentalAccountSuspension",enabled)
                            "/v1/auth/close" -> {
                                attempts++
                                assertFalse(JSONObject(saved).has("session"))
                                assertTrue(body?.str("code")==proof.code && bearer=="access")
                                if(lost)throw CloudError("network")
                                JSONObject()
                            }
                            "/v1/auth/cancel-closure" -> {
                                assertTrue(bearer==null && body?.str("username")=="owner" && !body.has("email"))
                                cancelled=true
                                JSONObject()
                            }
                            else -> error("unexpected connected action")
                        }
                    })
                    val before=client.restore()
                    assertTrue(runCatching{client.closeExperiment(before,secret,proof)}.isFailure)
                    assertEquals(0,attempts)
                    enabled=true
                    assertTrue(runCatching{client.closeExperiment(before.copy(closureSessionId="stale"),secret,proof)}.isFailure)
                    assertEquals(lost,runCatching{client.closeExperiment(before,secret,proof)}.isFailure)
                    assertEquals(1,attempts)
                    assertNull(client.restore().ownerId)
                    assertNull(client.background(before).ownerId)
                    enabled=false
                    assertNull(client.cancelExperiment(origin,"owner",secret,proof.code).ownerId)
                    assertTrue(cancelled)
                    assertEquals(local.tasks,GuestStore(db).home().tasks)
                }
            }
        }finally{db.close()}
    }
}
