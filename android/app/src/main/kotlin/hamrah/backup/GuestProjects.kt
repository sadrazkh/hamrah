package hamrah.backup

import hamrah.storage.GuestProjectRow
import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject

// The parent defines ownership. Closed fields prevent carrying sync metadata in the stored JSON.
private fun JSONObject.fields(vararg names: String) {
    require(keys().asSequence().toSet() == names.toSet())
}

private fun JSONObject.label(key: String, limit: Int) {
    val value = get(key) as String
    require(value.isNotBlank() && value.length <= limit)
    value.encodeToByteArray(throwOnInvalidSequence = true)
}

private fun JSONObject.date(key: String): String? {
    if (get(key) == JSONObject.NULL) return null
    val day = get(key) as String
    require(day in "1900-01-01".."2200-12-31" && LocalDate.parse(day).toString() == day)
    return day
}

private fun JSONObject.positive(key: String): Long {
    val value = get(key) as String
    return value.toLong().also { require(it > 0 && value == it.toString()) }
}

internal fun readProjects(
    list: JSONArray, workspace: String, tasks: Set<String>, claim: (String) -> String
): List<GuestProjectRow> {
    require(list.length() in 1..200)
    val linked = mutableSetOf<String>()
    var remaining = 10000
    return List(list.length()) { position ->
        val project = list.getJSONObject(position)
        project.fields("id", "title", "archived", "start", "deadline", "taskIds", "goals")
        val id = claim(project.get("id") as String)
        project.label("title", 120)
        require(project.get("archived") is Boolean)
        val start = project.date("start")
        val deadline = project.date("deadline")
        require(start == null || deadline == null || start <= deadline)
        val members = project.getJSONArray("taskIds")
        for (i in 0 until members.length()) {
            val task = members.get(i) as String
            require(task in tasks && linked.add(task))
        }
        val goals = project.getJSONArray("goals")
        require(goals.length() <= 100)
        var pending = 1000
        for (i in 0 until goals.length()) {
            val goal = goals.getJSONObject(i)
            goal.fields("id", "title", "unit", "target", "source", "due", "history")
            claim(goal.get("id") as String)
            goal.label("title", 120)
            goal.label("unit", 24)
            goal.positive("target")
            require(goal.get("source") == "manual")
            goal.date("due")
            val history = goal.getJSONArray("history")
            pending -= history.length()
            remaining -= history.length() + 1
            require(pending >= 0 && remaining >= 0)
            var total = 0L
            for (j in 0 until history.length()) {
                val point = history.getJSONObject(j)
                point.fields("id", "sequence", "amount", "day")
                claim(point.get("id") as String)
                require(point.get("sequence") == j + 1 && point.date("day") != null)
                total = Math.addExact(total, point.positive("amount"))
            }
        }
        GuestProjectRow(id, workspace, position, project.toString())
    }
}
