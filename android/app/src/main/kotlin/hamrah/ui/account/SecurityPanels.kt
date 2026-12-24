package hamrah.ui.account

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.icu.text.DateFormat
import android.icu.util.ULocale
import android.os.PersistableBundle
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import hamrah.R
import hamrah.composition.AccountSecurity
import hamrah.composition.AccountSecurity.Panel
import hamrah.sync.CloudDevice
import hamrah.sync.validUsername
import hamrah.ui.*
import java.time.Instant
import java.util.Date

private fun formatMoment(moment: Instant, fa: Boolean, time: Boolean = false): String =
    DateFormat.getInstanceForSkeleton(if (time) "yMMMdHm" else "yMMMd",
        ULocale(if (fa) "fa_IR@calendar=persian" else "en")).format(Date.from(moment))

/** Passwords and codes appear only in windows that Android keeps out of screenshots and recent apps. */
@Composable
private fun SecureDialog(security: AccountSecurity, title: Int, content: @Composable ColumnScope.() -> Unit) {
    Dialog(onDismissRequest = security::close, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn)) {
        Surface(shape = Radius, color = Color.White) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Heading(title)
                if (security.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (security.problem != 0) Surface(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
                    color = Amber, shape = Radius) {
                    Text(stringResource(security.problem), Modifier.padding(12.dp), color = Ink)
                }
                content()
            }
        }
    }
}

@Composable
private fun CloseButton(security: AccountSecurity, label: Int = R.string.cancel) {
    TextButton(onClick = security::close, enabled = !security.busy, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(label))
    }
}

/** Offered after sign-up or sign-in. It covers nothing, so the account stays usable. */
@Composable
internal fun CodeOffer(security: AccountSecurity) = Block(Amber) {
    Heading(R.string.security_offer)
    Text(stringResource(R.string.security_offer_hint), color = Ink)
    Button(onClick = { security.show(Panel.CODE) }, enabled = !security.busy) {
        Text(stringResource(R.string.security_code_create))
    }
    TextButton(onClick = security::dismissOffer, enabled = !security.busy) { Text(stringResource(R.string.security_later)) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SecurityCard(security: AccountSecurity, fa: Boolean) = Block {
    val status = security.status
    Heading(R.string.security_title)
    if (status?.supported == true) Text(status.createdAt?.let {
        stringResource(R.string.security_code_date, formatMoment(it, fa))
    } ?: stringResource(R.string.security_code_none), color = Muted)
    if (security.unchecked) {
        Text(stringResource(R.string.security_connect), color = Muted)
        TextButton(onClick = security::retry, enabled = !security.busy) { Text(stringResource(R.string.retry)) }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (status != null) OutlinedButton(onClick = { security.show(Panel.PASSWORD) }, enabled = !security.busy) {
            Text(stringResource(R.string.security_password))
        }
        if (status?.supported == true) CodeButton(security)
        OutlinedButton(onClick = { security.show(Panel.DEVICES) }, enabled = !security.busy) {
            Text(stringResource(R.string.security_devices))
        }
    }
}

@Composable
private fun CodeButton(security: AccountSecurity) {
    val exists = security.status?.createdAt != null
    // The offer above already has the button for a first code.
    if (exists || !security.offer) OutlinedButton(onClick = { security.show(Panel.CODE) }, enabled = !security.busy) {
        Text(stringResource(if (exists) R.string.security_code_replace else R.string.security_code_create))
    }
}

@Composable
internal fun SecurityDialogs(security: AccountSecurity, fa: Boolean) {
    when (security.panel) {
        Panel.PASSWORD -> SecureDialog(security, R.string.security_password) {
            if (security.done) PasswordChanged(security, fa) else ChangePassword(security)
        }
        Panel.CODE -> SecureDialog(security, R.string.security_code) {
            if (security.secret != null) ShowCode(security) else CreateCode(security)
        }
        Panel.DEVICES -> SecureDialog(security, R.string.security_devices) { Devices(security, fa) }
        Panel.RECOVER, null -> Unit
    }
}

// Plain remember keeps typed passwords out of saved instance state. Leaving the form forgets them.
@Composable
private fun NewPassword(fresh: String, repeat: String, current: String?, enabled: Boolean,
                        change: (String, String) -> Unit) {
    CredentialField(fresh, { change(it, repeat) }, R.string.security_new, KeyboardType.Password, enabled, 128,
        if (current != null && fresh.isNotEmpty() && fresh == current) R.string.security_same
        else R.string.cloud_password_hint)
    CredentialField(repeat, { change(fresh, it) }, R.string.security_repeat, KeyboardType.Password, enabled, 128,
        if (repeat.isNotEmpty() && repeat != fresh) R.string.security_mismatch else null)
}

@Composable
private fun ChangePassword(security: AccountSecurity) {
    var current by remember { mutableStateOf("") }
    var fresh by remember { mutableStateOf("") }
    var repeat by remember { mutableStateOf("") }
    Text(stringResource(R.string.security_change_hint), color = Muted)
    CredentialField(current, { current = it }, R.string.security_current, KeyboardType.Password, !security.busy, 128)
    NewPassword(fresh, repeat, current, !security.busy) { a, b -> fresh = a; repeat = b }
    Button(onClick = {
        security.changePassword(current, fresh)
        current = ""
    }, enabled = !security.busy && current.isNotEmpty() && fresh.length in 15..128 && fresh == repeat && fresh != current,
        modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.security_password)) }
    CloseButton(security)
}

@Composable
private fun PasswordChanged(security: AccountSecurity, fa: Boolean) {
    val status = security.status
    Text(stringResource(R.string.security_changed), color = Pine,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    if (status?.supported == true) {
        Text(status.createdAt?.let { stringResource(R.string.security_code_still, formatMoment(it, fa)) }
            ?: stringResource(R.string.security_code_none))
        OutlinedButton(onClick = { security.show(Panel.CODE) }, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(if (status.createdAt == null) R.string.security_code_create
                else R.string.security_code_replace))
        }
    }
    CloseButton(security, R.string.back)
}

@Composable
private fun CreateCode(security: AccountSecurity) {
    var password by remember { mutableStateOf("") }
    Text(stringResource(R.string.security_code_hint))
    if (security.status?.createdAt != null) Text(stringResource(R.string.security_code_replace_hint), color = Muted)
    CredentialField(password, { password = it }, R.string.security_current, KeyboardType.Password, !security.busy, 128)
    Button(onClick = {
        security.createCode(password)
        password = ""
    }, enabled = !security.busy && password.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(if (security.status?.createdAt == null) R.string.security_code_create
            else R.string.security_code_replace))
    }
    CloseButton(security)
}

/** The extra keeps the code out of the clipboard preview on Android 13 and later. */
private fun Context.copySecret(code: String) {
    val clip = ClipData.newPlainText("", code)
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}

@Composable
private fun ShowCode(security: AccountSecurity) {
    val code = security.secret?.code ?: return
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    Text(stringResource(R.string.security_code_once), fontWeight = FontWeight.Bold)
    Surface(Modifier.fillMaxWidth(), color = Mint, shape = Radius) {
        SelectionContainer {
            Text(code, Modifier.padding(16.dp).fillMaxWidth(), color = Ink, textAlign = TextAlign.Center,
                style = TextStyle(textDirection = TextDirection.Ltr, fontFamily = FontFamily.Monospace,
                    fontSize = 24.sp, lineHeight = 34.sp))
        }
    }
    OutlinedButton(onClick = {
        context.copySecret(code)
        copied = true
    }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.security_copy)) }
    if (copied) Text(stringResource(R.string.security_copied), color = Muted)
    Button(onClick = security::confirmSaved, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(R.string.security_saved))
    }
}

@Composable
private fun Devices(security: AccountSecurity, fa: Boolean) {
    var asking by remember { mutableStateOf<CloudDevice?>(null) }
    if (security.devices == null && !security.busy) {
        TextButton(onClick = { security.show(Panel.DEVICES) }) { Text(stringResource(R.string.retry)) }
    }
    for (device in security.devices.orEmpty()) key(device.id) {
        HorizontalDivider()
        Text(stringResource(if (device.android) R.string.security_android else R.string.security_web),
            fontWeight = FontWeight.SemiBold)
        Text(device.lastUsedAt?.let { stringResource(R.string.security_used, formatMoment(it, fa, true)) }
            ?: stringResource(R.string.security_since, formatMoment(device.createdAt, fa, true)), color = Muted)
        when {
            device.current -> Text(stringResource(R.string.security_here), color = Pine)
            asking != device -> OutlinedButton(onClick = { asking = device }, enabled = !security.busy) {
                Text(stringResource(R.string.cloud_logout))
            }
            else -> {
                Text(stringResource(R.string.security_device_question))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { security.signOutDevice(device) }, enabled = !security.busy) {
                        Text(stringResource(R.string.cloud_logout))
                    }
                    TextButton(onClick = { asking = null }, enabled = !security.busy) {
                        Text(stringResource(R.string.cancel))
                    }
                }
            }
        }
    }
    CloseButton(security, R.string.back)
}

/** Works without a session. A refusal here changes nothing on this device. */
@Composable
internal fun RecoverDialog(security: AccountSecurity, address: String, handle: String) {
    if (security.panel != Panel.RECOVER) return
    SecureDialog(security, R.string.security_forgot) {
        var username by remember { mutableStateOf(handle.takeIf(::validUsername).orEmpty()) }
        var code by remember { mutableStateOf("") }
        var fresh by remember { mutableStateOf("") }
        var repeat by remember { mutableStateOf("") }
        val enabled = !security.busy
        Text(stringResource(R.string.security_recover_hint), color = Muted)
        Text(address, color = Muted, style = TextStyle(textDirection = TextDirection.Ltr, fontSize = 14.sp))
        CredentialField(username, { username = it }, R.string.cloud_username, KeyboardType.Ascii, enabled, 40)
        // A password keyboard does not learn the code. The text stays visible so it can be checked.
        CredentialField(code, { code = it }, R.string.security_code, KeyboardType.Password, enabled, 100,
            R.string.security_code_help, secret = false)
        NewPassword(fresh, repeat, null, enabled) { a, b -> fresh = a; repeat = b }
        Button(onClick = { security.recover(address, username, code, fresh) },
            enabled = enabled && validUsername(username.trim()) && code.count(Char::isLetterOrDigit) == 28 &&
                fresh.length in 15..128 && fresh == repeat,
            modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.security_recover)) }
        CloseButton(security)
    }
}
