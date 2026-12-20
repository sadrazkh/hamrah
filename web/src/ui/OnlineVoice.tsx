import { useEffect, useRef, useState } from 'react'
import { Api } from '../sync/cloud'

type Props={t:(p:string,e:string)=>string; disabled:boolean;text:string;accept:(value:string)=>void}

export function OnlineVoice({t,disabled,text,accept}:Props){
  const [provider,show]=useState('')
  const [busy,wait]=useState(false)
  const [recording,setRecording]=useState(false)
  const [clip,save]=useState<Blob>()
  const [result,preview]=useState('')
  const [error,fail]=useState(false)
  const stop=useRef<(()=>void)|undefined>(undefined)
  const generation=useRef(0)
  function reset(){
    generation.current++
    stop.current?.()
    stop.current=undefined
    show('');wait(false);setRecording(false);save(undefined);preview('');fail(false)
  }
  useEffect(()=>{
    const pause=()=>{if(document.hidden) reset()}
    document.addEventListener('visibilitychange',pause)
    return ()=>{document.removeEventListener('visibilitychange',pause);generation.current++;stop.current?.()}
  },[])
  async function run(){
    const id=++generation.current
    fail(false);wait(true)
    const api=new Api()
    try{
      if(!provider){
        const info=await api.call<{provider:string}>('assistant/transcribe')
        if(!info.provider || !navigator.mediaDevices || typeof MediaRecorder==='undefined') throw Error()
        if(id===generation.current) show(info.provider)
      } else if(!clip){
        const mimeType=['audio/webm','audio/mp4'].find(v=>MediaRecorder.isTypeSupported(v))
        if(!mimeType) throw Error()
        const stream=await navigator.mediaDevices.getUserMedia({audio:true})
        const release=()=>stream.getTracks().forEach(track=>track.stop())
        if(id!==generation.current){release();return}
        stop.current=release
        const recorder=new MediaRecorder(stream,{mimeType,audioBitsPerSecond:32000})
        let failed=false
        const parts:Blob[]=[]
        recorder.ondataavailable=event=>parts.push(event.data)
        recorder.onerror=()=>{failed=true;release()}
        recorder.start()
        const timer=window.setTimeout(()=>stop.current?.(),10000)
        stop.current=()=>{
          clearTimeout(timer)
          if(recorder.state!=='inactive') recorder.stop()
          release()
        }
        recorder.onstop=()=>{
          clearTimeout(timer);release()
          if(id!==generation.current)return
          stop.current=undefined;setRecording(false)
          const data=new Blob(parts,{type:mimeType})
          if(failed||!data.size||data.size>180000) fail(true)
          else save(data)
        }
        setRecording(true)
      } else {
        const bytes=new Uint8Array(await clip.arrayBuffer())
        if(id!==generation.current)return
        let binary=''
        for(const byte of bytes) binary+=String.fromCharCode(byte)
        const reply=await api.call<{text:string}>('assistant/transcribe',{
          provider,locale:t('fa-IR','en'),format:clip.type.split('/')[1],
          audio:btoa(binary),allowExternalProcessing:true
        })
        if(id===generation.current) preview(reply.text)
      }
    } catch { if(id===generation.current){stop.current?.();fail(true)} }
    finally { if(id===generation.current){wait(false);if(clip)save(undefined)} }
  }
  const combined=(text+' '+result).trim()
  return <div className="cloud-stack">
    {provider && <small>{t('ضبط تا ۱۰ ثانیه. فقط با تأیید شما صوت به سرویس خارجی زیر می‌رود و ممکن است آنجا بماند.',
      'Record up to 10 seconds. Only if approved, this external service receives audio and may retain it.')} <bdi>{provider}</bdi></small>}
    {error && <small role="alert">{t('گفتار در دسترس نیست یا ضبط طولانی است. تایپ کنید یا دوباره تلاش کنید.',
      'Speech unavailable or clip too large. Type or retry.')}</small>}
    {result ? <><bdi>{result}</bdi>
      <button type="button" disabled={disabled||combined.length>4000} onClick={()=>{accept(combined);reset()}}>
        {t('درج برای ویرایش','Insert for editing')}</button></> :
      <button type="button" className="subtle" disabled={busy||(!recording&&disabled)} onClick={recording?()=>stop.current?.():run}>
        {!provider?t('گفتار آنلاین','Online dictation'):recording?t('پایان ضبط','Stop recording'):
          clip?t('ارسال همین ضبط برای تبدیل','Send this recording for transcription'):t('شروع ضبط','Record')}</button>}
    {provider && <button type="button" onClick={reset}>{busy && clip ? t('بستن پنجره، ارسال ادامه می‌یابد','Close while upload continues') : t('بستن','Close')}</button>}
  </div>
}
