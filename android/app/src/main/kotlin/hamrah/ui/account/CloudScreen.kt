package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import hamrah.R
import hamrah.composition.AccountModel
import hamrah.composition.AccountSecurity
import hamrah.storage.Home
import hamrah.sync.CloudState
import hamrah.sync.cloudConnectivity
import hamrah.sync.validUsername
import hamrah.sync.runForegroundSync
import hamrah.ui.*

@Composable
internal fun CloudScreen(vm: AccountModel, home: Home, fa: Boolean) {
    LaunchedEffect(vm) { vm.open() }
    val session = vm.state
    val signedIn = session?.ownerId != null
    val reviewing = session != null && (session.hasQueue || session.review.isNotEmpty() || session.pending)
    val owner = LocalLifecycleOwner.current
    val context = LocalContext.current.applicationContext
    val active = signedIn && !reviewing && session?.finance?.review == null
    LaunchedEffect(vm, owner, session?.ownerId, session?.origin, session?.workspaceId, session?.closureSessionId, active) {
        if (active) {
            owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                runForegroundSync(context.cloudConnectivity(), vm::disconnected, vm::poll,
                    subscribe = { if (session != null) vm.hints(session) })
            }
        }
    }
    val warning = session?.warning
    if (vm.busy) LinearProgressIndicator(Modifier.widthIn(max = 680.dp).fillMaxWidth())
    val taskPending = session?.taskPending == true
    val feedback = if (taskPending) R.string.cloud_task_pending else vm.problem.takeIf { it != 0 }
        ?: vm.syncStatus.takeIf { it != 0 && signedIn && !reviewing } ?: vm.notice
    val showRefresh = signedIn && !reviewing && (taskPending || feedback == R.string.cloud_task_conflict ||
        feedback == R.string.cloud_task_rejected || feedback == R.string.cloud_task_pending)
    if (feedback != 0) {
        Surface(Modifier.widthIn(max = 680.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
            color = if (vm.problem != 0 || taskPending || vm.syncStatus != 0) Amber else Mint, shape = Radius) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                Text(stringResource(feedback), color = Ink)
                if (showRefresh) TextButton(onClick = vm::refreshCloud, enabled = !vm.busy) {
                    Text(stringResource(R.string.cloud_refresh))
                }
            }
        }
    }
    key(session?.ownerId, reviewing, warning) {
        val width = Modifier.widthIn(max = 680.dp).fillMaxWidth()
        when {
            session == null -> {
                if (!vm.busy) Button(onClick = vm::open) { Text(stringResource(R.string.retry)) }
            }
            !signedIn -> SignIn(vm, session, width, fa)
            reviewing -> TransferReview(vm, session, fa, width)
            session.trash != null -> TrashScreen(vm, session, fa, width)
            else -> Dashboard(vm, session, home, fa, width)
        }
    }
}

@Composable
internal fun CredentialField(value: String, onChange: (String) -> Unit, label: Int, keyboard: KeyboardType,
                             enabled: Boolean, limit: Int, help: Int? = null,
                             secret: Boolean = keyboard == KeyboardType.Password) {
    OutlinedTextField(
        value = value, onValueChange = { if (it.length <= limit) onChange(it) }, label = { Text(stringResource(label)) },
        modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, autoCorrectEnabled = false),
        textStyle = TextStyle(textDirection = TextDirection.Ltr, fontSize = 16.sp),
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        supportingText = help?.let { { Text(stringResource(it)) } }
    )
}

@Composable
private fun SignIn(vm: AccountModel, session: CloudState, modifier: Modifier, fa: Boolean) {
    var signingUp by remember { mutableStateOf(false) }
    val defaultServer = stringResource(R.string.default_server)
    var origin by remember { mutableStateOf(session.origin.ifEmpty { defaultServer }) }
    var handle by remember { mutableStateOf(session.handle) }
    // Never save credentials to saved instance state. Clear the password on mode or destination changes.
    var password by remember(signingUp, handle, origin) { mutableStateOf("") }
    val address = origin.trim()
    val destination = handle.trim()
    val valid = address.startsWith("https://", ignoreCase = true) && password.length in 15..128 &&
        (validUsername(destination) || (!signingUp && '@' in destination))
    val focus = LocalFocusManager.current
    val security = vm.security
    LaunchedEffect(security) { security.load("") }
    LaunchedEffect(security.recovered) { if (security.recovered.isNotEmpty()) handle = security.recovered }
    RecoverDialog(security, address, destination)
    LazyColumn(modifier, verticalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(16.dp)) {
        item {
            Block {
                if (vm.testBuild && !signingUp && hamrah.sync.testOrigin(address)) {
                    ClosureExperiment(vm,session,fa,address,destination)
                }
                Heading(if (signingUp) R.string.cloud_register else R.string.cloud_sign_in)
                if (security.recovered.isNotEmpty()) Text(stringResource(R.string.security_recovered), color = Pine)
                Text(stringResource(R.string.cloud_optional), color = Muted)
                CredentialField(origin, { origin = it }, R.string.cloud_origin, KeyboardType.Uri,
                    !vm.busy, 300, R.string.cloud_origin_hint)
                CredentialField(handle, { handle = it },
                    if (signingUp) R.string.cloud_username else R.string.cloud_handle,
                    if (signingUp) KeyboardType.Ascii else KeyboardType.Email,
                    !vm.busy, 254, if (signingUp) R.string.cloud_username_hint else null)
                CredentialField(password, { password = it }, R.string.cloud_password,
                    KeyboardType.Password, !vm.busy, 128, R.string.cloud_password_hint)
                if (signingUp) Text(stringResource(R.string.cloud_recovery_hint), color = Muted)
                Button(
                    onClick = {
                        focus.clearFocus()
                        vm.signIn(address, destination, password, signingUp)
                        password = ""
                    },
                    enabled = !vm.busy && valid, modifier = Modifier.fillMaxWidth()
                ) {
                    Text(stringResource(if (signingUp) R.string.cloud_register else R.string.cloud_sign_in))
                }
                if (!signingUp && security.recoverable(address)) TextButton(onClick = {
                    vm.clearMessages()
                    security.show(AccountSecurity.Panel.RECOVER)
                }, enabled = !vm.busy && address.startsWith("https://", ignoreCase = true), modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.security_forgot))
                }
                TextButton(onClick = {
                    vm.clearMessages()
                    signingUp = !signingUp
                }, enabled = !vm.busy, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(if (signingUp) R.string.cloud_existing else R.string.cloud_register))
                }
            }
        }
    }
}

@Composable
internal fun Identity(session: CloudState) {
    Text(session.handle.ifBlank { session.ownerId.orEmpty() }, fontWeight = FontWeight.Bold,
        style = TextStyle(textDirection = TextDirection.Ltr, fontSize = 17.sp), color = Color.White)
    Text(session.origin, color = Sun, style = TextStyle(textDirection = TextDirection.Ltr, fontSize = 14.sp))
    Text(stringResource(R.string.cloud_workspace, session.workspaceId.orEmpty().takeLast(8), session.revision),
        color = Mint, fontSize = 13.sp)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Dashboard(vm: AccountModel, session: CloudState, home: Home, fa: Boolean, modifier: Modifier) {
    var tasks by remember { mutableStateOf(!session.finance.pending) }
    LaunchedEffect(session.finance.pending) { if (session.finance.pending) tasks = false }
    // Check again after the connection returns. A finished check is not repeated.
    LaunchedEffect(session.closureSessionId, vm.deferWrites) { vm.security.load(session.closureSessionId.orEmpty()) }
    SecurityDialogs(vm.security, fa)
    LazyColumn(modifier, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Block(Pine) {
                Identity(session)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = vm::refreshCloud, enabled = !vm.busy,
                        colors = ButtonDefaults.buttonColors(containerColor = Mint, contentColor = Pine)) {
                        Text(stringResource(R.string.cloud_refresh))
                    }
                    TextButton(onClick = vm::signOut, enabled = !vm.busy,
                        colors = ButtonDefaults.textButtonColors(contentColor = Color.White)) {
                        Text(stringResource(R.string.cloud_logout))
                    }
                }
            }
        }
        if (vm.security.offer) item { CodeOffer(vm.security) }
        item { SecurityCard(vm.security, fa) }
        if (vm.testBuild && hamrah.sync.testOrigin(session.origin)) item {
            ClosureExperiment(vm,session,fa,session.origin,session.handle)
        }
        if (session.completed) item {
            Block(Mint) { Text(stringResource(R.string.cloud_complete), color = Pine) }
        }
        if (vm.deferWrites) item { Block(Amber) { Text(stringResource(R.string.cloud_defer_hint)) } }
        if (session.edits.isNotEmpty()) {
            item { Heading(R.string.edit_queue) }
            items(session.edits, key = { "edit-" + it.id }) { edit -> EditCard(vm, edit, fa) }
        }
        if (!session.taskPending && !session.finance.pending && session.edits.isEmpty() && !vm.deferWrites)
            item { SelectSources(vm, home) }
        item {
            Heading(R.string.cloud_records)
            Text(stringResource(R.string.cloud_sync_hint), color = Muted)
            if (!session.finance.pending) Options(listOf("tasks" to R.string.agenda, "money" to R.string.finance_tab),
                if (tasks) "tasks" else "money") { tasks = it == "tasks" }
        }
        item { ConnectedToday(vm, session, fa) }
        item { CloudProjectList(vm, session, fa) }
        if (!session.finance.pending) cloudAssistant(vm, session, fa)
        if (tasks && !session.finance.pending) {
            item { CloudWriting(vm, session, fa) }
            item { CloudRoutines(vm, session, fa) }
            session.calendar?.let { review -> item { CalendarPanel(vm, session, review, fa) } }
            item { CreatePlanButton(vm, session, fa) }
            item {
                OutlinedButton(onClick = vm::openTrash, enabled = !vm.busy && !session.taskPending && !vm.deferWrites) {
                    Text(stringResource(R.string.cloud_trash))
                }
            }
            if (session.tasks.isEmpty()) item { Text(stringResource(R.string.no_tasks), color = Muted) }
            if (session.tasks.any { it.editable }) item { Text(stringResource(R.string.cloud_task_hint), color = Muted) }
            if (session.tasks.any { it.recurring }) item { Text(stringResource(R.string.cloud_series_hint), color = Muted) }
            val firstSlots = session.tasks.distinctBy { it.taskId }.mapTo(hashSetOf()) { it.id }
            items(session.tasks, key = { it.id }) { row ->
                val available = !vm.busy && !session.taskPending &&
                    (session.edits.isEmpty() || vm.deferWrites && session.edits.none { it.parent == row.taskId })
                Block {
                    Text(row.title, fontWeight = FontWeight.SemiBold)
                    val slot = listOfNotNull(row.date.takeIf { it.isNotBlank() }?.let { formatDay(it, fa) },
                        row.time).joinToString(" · ")
                    val status = stringResource(if (row.done) R.string.cloud_done else R.string.cloud_open)
                    Text(listOf(slot, status).filter { it.isNotBlank() }.joinToString(" · "), color = Muted)
                    if (row.editable) {
                        val action = stringResource(if (row.done) R.string.cloud_task_reopen else R.string.cloud_task_finish)
                        val description = stringResource(R.string.cloud_task_action, action, row.title, slot)
                        OutlinedButton(
                            onClick = { vm.changeTask(row) },
                            enabled = available,
                            modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = description }
                        ) { Text(action) }
                    }
                    if (row.id in firstSlots) ExtendSeriesButton(vm, row, fa, available && session.edits.isEmpty())
                    ReminderButton(vm, row, fa, available && session.edits.isEmpty())
                    TaskTools(vm, row, fa, available)
                }
            }
        } else {
            cloudFinance(vm, session, fa)
        }
    }
}
