package hamrah.ui.account

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.account.ClosurePreviewModel.Event
import hamrah.ui.account.ClosurePreviewModel.Phase
import java.time.Instant

@Composable
internal fun ClosureExperiment(vm: AccountModel, session: CloudState, fa: Boolean, origin: String, handle: String) {
    if (!vm.testBuild || !testOrigin(origin)) return
    fun t(p:String,e:String)=if(fa)p else e
    val cancel=session.ownerId==null
    if(cancel && !vm.busy) when(vm.closureResult) {
        Phase.CLOSING -> Text(t("فعالیت ابری متوقف شد. برای لغو ۳۰ روز فرصت دارید.","Cloud stopped. Cancel within 30 days."))
        Phase.FRESH_LOGIN -> Text(t("لغو شد. دوباره وارد شوید.","Cancelled. Sign in again."))
        Phase.UNKNOWN -> Text(t("وضعیت را جداگانه بررسی کنید. کد را نگه دارید.","Verify account status independently. Keep the saved code."))
        else -> Unit
    }
    key(origin,handle,session.closureSessionId) {
        var open by remember { mutableStateOf(false) }
        TextButton(enabled=!vm.busy && handle.isNotBlank(),onClick={open=true}) {
            Text(if(cancel)t("لغو بستن حساب آزمایشی","Cancel test closure") else t("بستن حساب آزمایشی","Close test account"))
        }
        if(open) {
            val proof=remember { if(cancel)null else ClosureProof() }
            var state by remember { mutableStateOf(if(cancel)
                // Cancellation eligibility is authoritative on the server. No local timestamp is inferred.
                ClosurePreviewModel.State(false,Phase.CLOSING,Instant.MAX)
                else ClosurePreviewModel.State(true)) }
            var password by remember { mutableStateOf("") }
            var code by remember { mutableStateOf("") }
            fun update(event:Event) { state=ClosurePreviewModel.reduce(state,event,Instant.now()) }
            Dialog(onDismissRequest={open=false},properties=DialogProperties(securePolicy=SecureFlagPolicy.SecureOn)) {
                Surface {
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        Text("$origin · $handle")
                        Text(t("این کار با خروج متفاوت است. کد و رمز را بیرون از همراه نگه دارید. بدون هر دو، بازگشت ممکن نیست.",
                            "This differs from sign-out. Save your password and code outside Hamrah. Losing either prevents recovery."))
                        if(!cancel && !state.saved) Text(requireNotNull(proof).code)
                        if(state.saved) OutlinedTextField(code,{ value ->
                            code=value.take(43)
                            update(Event.Matched(proof?.check(code) ?: validSavedCode(code)))
                        },singleLine=true,visualTransformation=PasswordVisualTransformation(),
                            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
                            label={Text(t("کد ذخیره‌شده","Saved recovery code"))})
                        OutlinedTextField(password,{password=it.take(128);update(Event.Confirmed(false))},
                            singleLine=true,visualTransformation=PasswordVisualTransformation(),
                            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
                            label={Text(t("رمز عبور فعلی","Current password"))})
                        ClosurePreview(state,Instant.now(),state.matched && password.length in 15..128 && !vm.busy) { event ->
                            if(event is Event.Saved) { code="";update(Event.Matched(false));proof?.check("") }
                            update(event)
                            if(event==Event.Submit && state.phase in listOf(Phase.AWAITING_CLOSE,Phase.AWAITING_CANCEL)){
                                val secret=password
                                val recovery=code
                                code="";password="";open=false
                                vm.submitClosure(cancel) {
                                    if(cancel)cancelExperiment(origin,handle,secret,recovery)
                                    else closeExperiment(session,secret,requireNotNull(proof))
                                }
                            }
                        }
                        TextButton(onClick={open=false}){Text(t("بازگشت","Back"))}
                    }
                }
            }
        }
    }
}
