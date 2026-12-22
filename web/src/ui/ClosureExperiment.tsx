import { useState } from 'react'
import { type Access, type Api, Problem } from '../sync/cloud'
import { exchangeClosure, RecoveryProof, testOrigin, validCode } from '../sync/closure'
import { ClosurePreview, closurePreview, type ClosureState } from './ClosurePreview'

type Props={
  api:Api;access?:Access;enabled:boolean;busy:boolean;stop:()=>Promise<void>
  run:(action:()=>Promise<void>,authenticated?:boolean)=>Promise<void>
  t:(fa:string,en:string)=>string
}

export function ClosureExperiment(props:Props){
  const [result,report]=useState<"closed"|"unknown"|"cancelled"|"denied">()
  if(!testOrigin(location.origin) || !navigator.locks || (props.access && !props.enabled))return null
  const {t}=props
  return <>
    {!props.access&&result&&<p role="status">{
      result==='closed'?t('فعالیت ابری متوقف شد. برای لغو ۳۰ روز فرصت دارید.','Cloud stopped. Cancel within 30 days.'):
      result==='unknown'?t('وضعیت را جداگانه بررسی کنید. کد را نگه دارید.','Check account status independently. Keep the saved code.'):
      result==='denied'?t('درخواست پذیرفته نشد. دوباره وارد شوید.','Request denied. Sign in again.'):
        t('لغو شد. دوباره وارد شوید.','Cancelled. Sign in again.')
    }</p>}
    <Experiment key={props.access?.actor.sessionId??'signed-out'} {...props} report={report}/>
  </>
}

function Experiment({api,access,busy,stop,run,t,report}:Props & {report:(value:"closed"|"unknown"|"cancelled"|"denied")=>void}){
  const [proof,setProof]=useState<RecoveryProof>()
  const [stage,setStage]=useState<ClosureState>()
  const [password,secret]=useState('')
  const [code,reenter]=useState('')
  const [identifier,identify]=useState('')
  const [denied,deny]=useState(false)
  const reset=()=>{
    secret('');reenter('');identify('');setProof(undefined);setStage(undefined);deny(false)
  }
  if(!stage)return <button type="button" disabled={busy} onClick={()=>{
    if(access){
      setProof(new RecoveryProof())
      setStage({status:'active',creationEnabled:true,proofSaved:false,proofMatch:false,confirmed:false})
    }else setStage({status:'suspended',cancellationOpen:true})
  }}>{access?t('بستن حساب آزمایشی','Close test account'):t('لغو بستن حساب آزمایشی','Cancel test closure')}</button>
  const active=stage.status==='active'
  const cancelling=stage.status==='suspended'
  const verified=password.length>=15 && (active?proof?.matches(code)===true:validCode(code)&&!!identifier.trim())
  function submit(){
    if(!stage||!verified||busy)return
    const pending=closurePreview(stage,{type:active?'request':'cancel'})
    if(pending===stage)return
    setStage(pending)
    secret('');reenter('');identify('');setProof(undefined)
    void run(async()=>{
      try{
        await exchangeClosure(location.origin,api,access
          ? {kind:'close',access,password,code,proof:proof!,confirmed:active&&stage.confirmed}
          : {kind:'cancel',password,code,identifier},stop)
        report(active?'closed':'cancelled')
        setStage(closurePreview(pending,{type:active?'request-accepted':'cancel-completed'}))
      }catch(e){
        if(e instanceof Problem && e.status>=400 && e.status<500){deny(true);report('denied')}
        else report('unknown')
        setStage(closurePreview(pending,{type:'response-lost'}))
      }
    },false)
  }
  return <fieldset className="cloud-stack" disabled={busy}>
    <p>{t('بستن حساب با خروج متفاوت است. کد و رمز را بیرون از همراه نگه دارید. بدون هر دو، بازگشت ممکن نیست.',
      'This differs from sign-out. Save your password and code outside Hamrah. Losing either prevents recovery.')}</p>
    {active&&!stage.proofSaved && <bdi dir="ltr">{proof?.code}</bdi>}
    {cancelling&&<label>{t('نام کاربری یا ایمیل','Username or email')}
      <input value={identifier} maxLength={254} autoComplete="off" onChange={e=>identify(e.target.value)}/></label>}
    {(cancelling||active&&stage.proofSaved)&&<label>{t('کد ذخیره‌شده','Saved code')}
      <input type="password" autoComplete="off" spellCheck={false} value={code} maxLength={43} onChange={e=>{
        reenter(e.target.value)
        if(active)setStage(closurePreview(stage,{type:'proof',field:'proofMatch',value:!!proof?.matches(e.target.value)}))
      }}/></label>}
    {(active||cancelling)&&<label>{t('رمز عبور فعلی','Current password')}
      <input type="password" autoComplete="off" value={password} maxLength={128} onChange={e=>{
        secret(e.target.value)
        if(active)setStage(closurePreview(stage,{type:'proof',field:'confirmed',value:false}))
      }}/></label>}
    {denied&&<p role="alert">{t('درخواست پذیرفته نشد.','Request denied.')}</p>}
    <ClosurePreview state={stage} locale={t('fa','en')==='fa'?'fa':'en'} verified={verified}
      onEvent={event=>{
        if(event.type==='proof'){
          if(event.field==='proofSaved'){
            reenter('')
            setStage(closurePreview(closurePreview(stage,{type:'proof',field:'proofMatch',value:false}),event))
          }else if(event.field==='confirmed')setStage(closurePreview(stage,event))
        }else if(event.type==='request'||event.type==='cancel')submit()
      }}
      onInspect={()=>void run(async()=>{ await api.call('auth/session');reset() },false)} onSignIn={reset}/>
    <button type="button" onClick={reset}>{t('بازگشت','Back')}</button>
  </fieldset>
}
