package hamrah.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.composition.AccountModel
import hamrah.storage.PrivateWriting
import hamrah.sync.*
import kotlinx.coroutines.delay

@Composable
internal fun CloudWriting(vm: AccountModel, session: CloudState, fa: Boolean) {
    fun t(p:String,e:String)=if(fa) p else e
    fun perform(action:PrivateAction) = vm.run { privateAction(session,action) }
    key(session.ownerId,session.workspaceId,session.origin,session.finance.epoch) {
        var open by remember { mutableStateOf(false) }
        val view=session.writing
        var valid by remember(view?.until) { mutableStateOf((view?.until ?: 0)>System.currentTimeMillis()) }
        LaunchedEffect(view?.until) {
            delay(((view?.until ?: 0)-System.currentTimeMillis()).coerceAtLeast(0))
            valid=false
        }
        Column {
            TextButton(enabled=!vm.busy,onClick={
                open=!open
                if(open && !valid) perform(PrivateAction.Read)
            }) { Text(if(open)t("بستن نوشته‌ها","Close private writing") else t("نوشته‌های خصوصی ابری","Cloud private writing")) }
            if(open) {
                Text(t("متن را سرور می‌خواند. ارسال فقط با تأیید شماست. پیش‌نویس روی این دستگاه می‌ماند.",
                    "The server can read synced text. Only confirmed changes are sent. Drafts stay on this device."))
                Button(enabled=!vm.busy,onClick={perform(PrivateAction.Read)}) {
                    Text(t("تازه‌سازی نوشته‌ها","Refresh private writing"))
                }
            }
            if(open && view!=null && valid) {
                LaunchedEffect(session.revision) {
                    if(!vm.busy && !vm.deferWrites) perform(PrivateAction.Read)
                }
                val online=!vm.busy && !vm.deferWrites
                view.pending.forEach { draft ->
                    val id=draft.getString("operationId")
                    val content=draft.getJSONObject("payload").getJSONObject("content")
                    Text(content.getString("title")+" · "+draft.getString("baseVersion"))
                    Text(content.getString("body"))
                    Button(enabled=online,onClick={perform(PrivateAction.Send(id))}) {
                        Text(if(draft.str("type")=="writing.resolve")
                            t("تأیید جایگزینی همهٔ نسخه‌ها","Confirm replacing all versions")
                            else t("تأیید ارسال","Confirm upload"))
                    }
                    TextButton(enabled=!vm.busy,onClick={perform(PrivateAction.Discard(id))}) {
                        Text(t("حذف پیش‌نویس","Discard draft"))
                    }
                }
                view.records.filter { it.str("state")=="active" }.forEach { row ->
                    val heads=row.getJSONArray("heads").objects()
                    key(row.str("id"),row.str("version")) {
                        var expanded by remember { mutableStateOf(false) }
                        TextButton(onClick={expanded=!expanded}) {
                            Text(heads.first().getString("title")+" · "+t("نسخه‌ها","Versions")+" "+heads.size)
                        }
                        if(expanded) {
                            heads.forEachIndexed { index,head ->
                                var body by remember { mutableStateOf(head.getString("body")) }
                                Text(head.getString("title")+" · "+head.str("day").orEmpty()+" · "+head.getJSONArray("tags"))
                                OutlinedTextField(body,{if(it.length<=4000)body=it},maxLines=8,
                                    label={ Text(t("متن","Body")+" "+(index+1)) })
                                TextButton(enabled=!vm.busy,onClick={
                                    perform(PrivateAction.Save(writingDraft(row,index,body)))
                                }) { Text(if(heads.size>1)t("انتخاب برای ادغام و بررسی","Choose for merge review")
                                    else t("ذخیرهٔ پیش‌نویس","Save draft")) }
                            }
                            row.getJSONArray("items").objects().forEach {
                                Text((if(it.getBoolean("done")) "✓ " else "○ ")+it.getString("text"))
                            }
                        }
                    }
                }
                var copy by remember { mutableStateOf(false) }
                TextButton(enabled=online,onClick={copy=!copy}) { Text(t("انتقال انتخابی نوشتهٔ مهمان","Copy a selected guest entry")) }
                if(copy) {
                    var rows by remember { mutableStateOf(emptyList<PrivateWriting>()) }
                    LaunchedEffect(Unit) { rows=vm.guestWriting() }
                    rows.forEach { row ->
                        TextButton(enabled=online,onClick={perform(PrivateAction.Copy(row.id,false))}) {
                            Text(t("پیش‌نمایش","Preview")+" · "+row.title)
                        }
                    }
                    view.review?.let {
                        val row=PrivateWriting.read(it.getJSONObject("snapshot"))
                        Text(row.title+" · "+row.day.orEmpty()+" · "+row.tags.joinToString())
                        Text(row.body)
                        row.checklist.forEach { line -> Text((if(line.done)"✓ " else "○ ")+line.text) }
                        Button(enabled=online,onClick={perform(PrivateAction.Copy(row.id,true))}) {
                            Text(t("تأیید کپی به فضای ابری","Confirm private cloud copy"))
                        }
                        TextButton(enabled=!vm.busy,onClick={perform(PrivateAction.Cancel)}) { Text(t("لغو","Cancel")) }
                    }
                }
            }
        }
    }
}
