package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.GuestDb
import hamrah.sync.*
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ProjectWritesTest {
    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
    @After fun close() = db.close()
    private fun id() = UUID.randomUUID().toString()
    private val ws = id()
    private val epoch = id()
    private val task = id()
    private val project = id()
    private val goal = id()
    private val progress = id()
    private val session = JSONObject().put("origin", "https://example.invalid").put("email", "test")
        .put("userId", id()).put("workspace", ws).put("accessExpiresAt", Instant.now().plusSeconds(1200))
        .put("expiresAt", Instant.now().plusSeconds(1200)).put("accessToken", id()).put("refreshToken", id())
    private val replica = JSONObject().put("projection",REPLICA_PROJECTION).put("epoch",epoch).put("revision",1).put("cursor","1")
        .put("task",JSONObject().put(task,JSONObject().put("title","Tea").put("state","open").put("_version","3")))
        .put("project",JSONObject().put(project,JSONObject().put("title","Trip").put("state","active").put("_version","1")))
        .put("goal",JSONObject().put(goal,JSONObject().put("title","Walk").put("source","manual").put("unit","km")
            .put("target","10").put("manualTotal","0").put("projectId",project).put("_version","1")))
    private var saved = JSONObject().put("session",session).put("replica",replica).toString()
    private val storage = object : CloudStorage {
        override fun read() = saved
        override fun write(data: String) { saved = data }
    }
    private var pushes = 0
    private var archive = false
    private var lose = false
    private var missing = false
    private var accepted: JSONObject? = null
    private var updates = JSONArray()
    private fun change(kind:String,id:String,value:JSONObject,version:String) =
        JSONObject().put("kind",kind).put("id",id).put("action","upsert").put("value",value).put("version",version)
    private fun client() = CloudClient(db,storage,CloudTransport { _,path,body,_ ->
        val route = path.removePrefix("/v1/").substringBefore('?')
        when (route) {
            "capabilities" -> JSONObject().put("supportedCommands", JSONArray().put("SetTaskProject").put("LogGoalProgress"))
            "sync/ack" -> JSONObject()
            "sync/changes" -> {
                if (archive) {
                    updates.put(change("project",project,JSONObject().put("title","Trip").put("state","archived"),"2"))
                    archive = false
                }
                val batches = JSONArray()
                if (updates.length()>0) batches.put(JSONObject().put("revision","2").put("changes",updates))
                updates = JSONArray()
                JSONObject().put("schemaVersion",1).put("epoch",epoch).put("workspaceId",ws)
                    .put("nextCursor","next").put("hasMore",false).put("batches",batches)
            }
            "sync/push" -> {
                pushes++
                val cmd = body!!.getJSONArray("commands").getJSONObject(0)
                val link = cmd.getString("type") == "SetTaskProject"
                val target = if(link) task else goal
                assertEquals(target,cmd.getString("entityId"))
                assertEquals(if(link) "3" else "1",cmd.getString("baseVersion"))
                val ids = JSONArray().put(target)
                if (link) {
                    assertEquals(project,cmd.getJSONObject("payload").getString("projectId"))
                    updates.put(change("task",task,JSONObject().put("title","Tea").put("state","open").put("projectId",project),"4"))
                } else {
                    val original = replica.getJSONObject("goal").getJSONObject(goal)
                    updates.put(change("goal",goal,original.put("manualTotal","3"),"2"))
                    updates.put(change("goal_progress",progress,JSONObject().put("goalId",goal).put("goalVersion","2")
                        .put("delta","3").put("milestoneDay","2030-01-02"),"1"))
                    ids.put(progress)
                }
                accepted = JSONObject().put("status","accepted").put("operationId",cmd.getString("operationId"))
                    .put("entityId",target).put("entityVersion",if(link) "4" else "2")
                    .put("epoch",epoch).put("revision","2").put("resultIds",ids)
                if (lose) throw CloudError("network")
                JSONObject().put("results",JSONArray().put(accepted))
            }
            else -> {
                check(route.startsWith("sync/receipts/"))
                if (missing) throw CloudError("receipt.missing")
                requireNotNull(accepted).also { assertTrue(route.endsWith(it.getString("operationId"))) }
            }
        }
    })
    @Test fun commandShapesAndStaleUnlink() {
        val projectRow = replica.cloudProjects().single()
        val row = replica.taskRows("scope").single()
        assertTrue(replica.canLink(linkProject(row,projectRow)))
        assertFalse(replica.canLink(linkProject(row.copy(taskVersion = "1"),projectRow)))
        assertFalse(replica.canLink(linkProject(row,projectRow.copy(version = "2"))))
        val unlink = linkProject(row,null)
        assertFalse(replica.canLink(unlink))
        replica.getJSONObject("task").getJSONObject(task).put("projectId",project)
        assertTrue(replica.canLink(unlink))
        assertTrue(unlink.getJSONObject("payload").getBoolean("unlink"))
        replica.getJSONObject("project").getJSONObject(project).put("state","archived")
        assertFalse(replica.canLink(unlink))
        assertEquals("1",archiveProject(projectRow).getString("baseVersion"))
        assertTrue(runCatching { newProject("Trip","2030-01-03","2030-01-02") }.isFailure)
        val create = newProject("Trip","2030-01-02","2030-01-03")
        assertEquals("2030-01-03",create.getJSONObject("payload").getString("dueOn"))
        assertEquals("1",create.expectedTaskVersion())
        val financial = newGoal(projectRow,"Travel","۲۰","km","2030-01-03",true).getJSONObject("payload")
        assertEquals("IRR",financial.getString("unit"))
        assertEquals("20",financial.getString("target"))
        val manual = projectRow.goals.single()
        assertTrue(runCatching { logGoal(manual.copy(manualTotal=null),"1","2030-01-01") }.isFailure)
        assertTrue(runCatching { logGoal(manual.copy(manualTotal="1"),Long.MAX_VALUE.toString(),"2030-01-01") }.isFailure)
    }

    @Test fun archivedDestinationRetainsPendingLinkAndTask() = runBlocking {
        val state = client().restore()
        val queued = client().writeProject(state,linkProject(state.tasks.single(),state.projects.single()),true)
        val operation = queued.edits.single().id
        archive = true
        val current = client().refresh()
        assertTrue(current.projects.single().archived)
        assertEquals(operation,current.edits.single().id)
        assertEquals("stale",current.edits.single().reason)
        assertEquals(task,current.tasks.single().taskId)
        assertEquals(0,pushes)
    }
    @Test fun offlineMembershipReusesOperationAcrossRestart() = runBlocking {
        val state = client().restore()
        val op = client().writeProject(state,linkProject(state.tasks.single(),state.projects.single()),true).edits.single().id
        assertEquals(0,pushes)
        lose = true
        assertTrue(runCatching { client().refresh() }.isFailure)
        assertEquals(op,accepted!!.getString("operationId"))
        val result = client().refresh()
        assertTrue(result.edits.isEmpty())
        assertEquals(task,result.projects.single().tasks.single().id)
        assertEquals(1,pushes)
    }
    @Test fun lostProgressReceiptNeverDispatchesTwice() = runBlocking {
        val state = client().restore()
        lose = true
        val cmd = logGoal(state.projects.single().goals.single(),"۳","2030-01-02")
        assertTrue(runCatching { client().writeProject(state,cmd,false) }.isFailure)
        missing = true
        assertTrue(runCatching { client().refresh() }.isFailure)
        assertTrue(client().restore().taskPending)
        missing = false
        val goal = client().refresh().projects.single().goals.single()
        assertEquals("3",goal.manualTotal)
        assertEquals("2030-01-02",goal.milestones.single().day)
        assertEquals(1,pushes)
    }
}
