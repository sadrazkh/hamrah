package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.composition.AccountModel
import hamrah.composition.AccountSecurity.Panel
import hamrah.storage.GuestDb
import hamrah.sync.CloudClient
import hamrah.sync.CloudError
import hamrah.sync.UrlTransport
import hamrah.sync.serverTime
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AccountSecurityTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
    private val server = SecurityServer()
    private val origin = "https://example.invalid"
    private val fresh = UUID.randomUUID().toString()

    @After fun close() = db.close()

    private suspend fun AccountModel.settle() { while (busy || security.busy) delay(5) }

    private suspend fun CoroutineScope.signedIn(): AccountModel {
        val model = AccountModel(ApplicationProvider.getApplicationContext(), db, this, CloudClient(db, server, server))
        model.signIn(origin, "Test_User9", server.password, false)
        model.settle()
        assertNotNull(model.state?.ownerId)
        model.security.load(model.state!!.closureSessionId!!)
        return model
    }

    /** A queued edit is the thing a careless sign-out would strand. */
    private suspend fun AccountModel.queue() {
        disconnected()
        changeTask(state!!.tasks.single())
        settle()
        assertEquals(1, state!!.edits.size)
    }

    @Test fun wrongPasswordKeepsTheSessionAndQueuedEdits() = runBlocking {
        val model = signedIn()
        model.queue()
        val security = model.security
        for ((refusal, message) in listOf(null to R.string.security_wrong, "password.locked" to R.string.security_locked,
            "access.rate_limited" to R.string.cloud_wait, "input.invalid" to R.string.cloud_invalid,
            "service.unavailable" to R.string.cloud_unavailable)) {
            server.refusal = refusal
            security.show(Panel.PASSWORD)
            security.changePassword("wrong password entered", fresh)
            model.settle()
            assertEquals(message, security.problem)
            assertFalse(security.done)
            security.show(Panel.CODE)
            assertEquals(0, security.problem)
            security.createCode("wrong password entered")
            model.settle()
            assertEquals(message, security.problem)
            assertNull(security.secret)
        }
        assertFalse(server.calls.contains("auth/refresh"))
        model.open()
        model.settle()
        assertNotNull(model.state?.ownerId)
        assertEquals(1, model.state!!.edits.size)
    }

    @Test fun passwordChangeKeepsThisDeviceAndSendsItsQueue() = runBlocking {
        val model = signedIn()
        model.queue()
        model.security.show(Panel.PASSWORD)
        model.security.changePassword(server.password, fresh)
        model.settle()
        assertTrue(model.security.done)
        assertEquals(0, model.security.problem)
        assertEquals(fresh, server.password)
        assertEquals(1, server.devices.size)
        assertEquals(1, model.state!!.edits.size)
        model.refreshCloud()
        model.settle()
        assertTrue(server.done)
        assertTrue(model.state!!.edits.isEmpty())
        assertFalse(server.calls.contains("auth/refresh"))
        assertFalse(server.saved!!.contains(fresh))
    }

    @Test fun codeIsShownOnceAndNeverStored() = runBlocking {
        val model = signedIn()
        val security = model.security
        assertTrue(security.offer)
        security.show(Panel.CODE)
        security.createCode(server.password)
        model.settle()
        val code = server.code!!
        assertEquals(code, security.secret!!.code)
        assertFalse(security.secret.toString().contains(code))
        assertFalse(server.saved!!.contains(code))
        assertEquals(server.codeCreated, security.status!!.createdAt)
        assertFalse(security.offer)
        // A stray back press must not lose the only copy.
        security.close()
        assertEquals(code, security.secret!!.code)
        security.confirmSaved()
        assertNull(security.secret)
        assertNull(security.panel)
    }

    @Test fun offerIsMadeOncePerSignIn() = runBlocking {
        val model = signedIn()
        assertTrue(model.security.offer)
        model.security.dismissOffer()
        model.settle()
        assertFalse(model.security.offer)
        // A new process reads the same session.
        val next = AccountModel(ApplicationProvider.getApplicationContext(), db, this, CloudClient(db, server, server))
        next.open()
        next.settle()
        next.security.load(next.state!!.closureSessionId!!)
        assertFalse(next.security.offer)
        next.signOut()
        next.settle()
        next.signIn(origin, "Test_User9", server.password, false)
        next.settle()
        next.security.load(next.state!!.closureSessionId!!)
        assertTrue(next.security.offer)
    }

    @Test fun olderServerAndEmailAccountsHideWhatTheyCannotDo() = runBlocking {
        server.older = true
        val old = signedIn()
        assertTrue(old.security.missing)
        assertFalse(old.security.offer)
        old.security.show(Panel.DEVICES)
        old.settle()
        assertEquals(2, old.security.devices!!.size)
        assertNull(old.security.devices!!.first().lastUsedAt)
        old.signOut()
        old.settle()
        old.security.show(Panel.RECOVER)
        old.security.recover(origin, "Test_User9", "2345", fresh)
        old.settle()
        assertEquals(R.string.cloud_unsupported, old.security.problem)
        assertFalse(old.security.recoverable("$origin/"))
        assertTrue(old.security.recoverable("https://other.invalid"))
        assertNotNull(old.state)
        server.older = false
        server.email = true
        val email = signedIn()
        assertFalse(email.security.missing)
        assertFalse(email.security.status!!.supported)
        assertFalse(email.security.offer)
        email.security.show(Panel.CODE)
        email.security.createCode(server.password)
        email.settle()
        assertEquals(R.string.security_code_unsupported, email.security.problem)
    }

    @Test fun recoveryReturnsToSignInWithTheUsername() = runBlocking {
        val model = signedIn()
        val security = model.security
        security.show(Panel.CODE)
        security.createCode(server.password)
        model.settle()
        val code = security.secret!!.code
        security.confirmSaved()
        model.signOut()
        model.settle()
        security.show(Panel.RECOVER)
        security.recover(origin, "Test_User9", "wrong", fresh)
        model.settle()
        assertEquals(R.string.security_recover_denied, security.problem)
        assertEquals(Panel.RECOVER, security.panel)
        security.recover(origin, " Test_User9 ", code, fresh)
        model.settle()
        assertEquals("Test_User9", security.recovered)
        assertNull(security.panel)
        assertNull(model.state?.ownerId)
        model.signIn(origin, security.recovered, fresh, false)
        model.settle()
        security.load(model.state!!.closureSessionId!!)
        assertEquals("", security.recovered)
        // The code worked once, so the account needs another.
        assertTrue(security.offer)
    }

    @Test fun lostRepliesSayWhatMayHaveHappened() = runBlocking {
        val model = signedIn()
        val security = model.security
        server.loseReply = true
        security.show(Panel.PASSWORD)
        security.changePassword(server.password, fresh)
        model.settle()
        assertEquals(R.string.security_change_unknown, security.problem)
        security.show(Panel.CODE)
        security.createCode(fresh)
        model.settle()
        assertEquals(R.string.security_code_unknown, security.problem)
        assertNull(security.secret)
        server.loseReply = false
        server.offline = true
        security.show(Panel.DEVICES)
        model.settle()
        assertEquals(R.string.cloud_network, security.problem)
        assertNull(security.devices)
        assertNotNull(model.state?.ownerId)
        security.show(Panel.RECOVER)
        security.recover(origin, "Test_User9", "2345", fresh)
        model.settle()
        assertEquals(R.string.security_recover_unknown, security.problem)
    }

    @Test fun anotherDeviceCanBeSignedOut() = runBlocking {
        val model = signedIn()
        val security = model.security
        security.show(Panel.DEVICES)
        model.settle()
        assertEquals(listOf(true, false), security.devices!!.map { it.current })
        assertNotNull(security.devices!!.first().lastUsedAt)
        security.signOutDevice(security.devices!!.last())
        model.settle()
        assertEquals(1, security.devices!!.size)
        assertEquals(1, server.devices.size)
        assertNotNull(model.state?.ownerId)
        // This device has its own sign-out button, which also clears its copy.
        security.signOutDevice(security.devices!!.single())
        assertFalse(security.busy)
        assertEquals(1, server.calls.count { it == "auth/revoke" })
    }

    @Test fun endedSessionLeavesTheAccountScreen() = runBlocking {
        val model = signedIn()
        server.revoked = true
        model.security.show(Panel.PASSWORD)
        model.security.changePassword(server.password, fresh)
        model.settle()
        while (model.state?.ownerId != null || model.busy) delay(5)
        assertEquals(R.string.cloud_denied, model.problem)
        assertNull(model.security.panel)
        assertNotEquals(fresh, server.password)
    }

    @Test fun serverTimesNeedNoZuluSuffix() {
        // Robolectric runs on a newer Java than older phones, so check the parser that every version has.
        assertEquals(Instant.ofEpochSecond(1798880400, 123456700), serverTime("2027-01-02T09:00:00.1234567+00:00"))
        assertEquals(serverTime("2027-01-02T09:00:00Z"), serverTime("2027-01-02T09:00:00+00:00"))
    }

    private class Reply(url: URL, private val status: Int, private val body: String) : HttpURLConnection(url) {
        override fun connect() = Unit
        override fun disconnect() = Unit
        override fun usingProxy() = false
        override fun getResponseCode() = status
        override fun getOutputStream() = ByteArrayOutputStream()
        override fun getInputStream() = ByteArrayInputStream(body.encodeToByteArray())
        override fun getErrorStream() = ByteArrayInputStream(body.encodeToByteArray())
    }

    @Test fun onlyTheNewRoutesGainErrorCodes() {
        fun code(path: String, status: Int, body: String = "") = assertThrows(CloudError::class.java) {
            UrlTransport { Reply(it, status, body) }.request(origin, path, null, null)
        }.code
        assertEquals("password.locked", code("/v1/auth/password", 429, """{"code":"password.locked"}"""))
        assertEquals("access.rate_limited", code("/v1/auth/password", 429))
        assertEquals("access.rate_limited", code("/v1/auth/login", 429, """{"code":"other"}"""))
        assertEquals("password.incorrect", code("/v1/auth/recovery-code", 422, """{"code":"password.incorrect"}"""))
        assertEquals("recovery.unsupported", code("/v1/auth/recovery-code", 409, """{"code":"recovery.unsupported"}"""))
        for (path in listOf("password", "recovery-code", "recover", "devices"))
            assertEquals("unsupported", code("/v1/auth/$path", 404, "<html>"))
        assertEquals("server", code("/v1/auth/login", 404))
        assertEquals("receipt.missing", code("/v1/sync/receipts/1", 404, """{"code":"receipt.missing"}"""))
    }
}
