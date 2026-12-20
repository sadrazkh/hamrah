import { useState } from 'react'
import { Api } from '../sync/cloud'

type Props={t:(fa:string,en:string)=>string;disabled:boolean;text:string;accept:(text:string)=>void}

export function modelLines(result:string){
  const lines=result.split('\n')
  if (lines.length>2 || lines.some(line=>!line.trim() || /[\r\t]/.test(line))) throw Error('model.invalid')
  return lines
}

export function TextModel(props:Props){
  // Editing or switching locale invalidates provider disclosure, preview and pending responses.
  return <ModelReview key={props.t('fa','en')+props.text} {...props}/>
}

function ModelReview({t,disabled,text,accept}:Props){
  const [provider,show]=useState('')
  const [busy,wait]=useState(false)
  const [message,tell]=useState('')
  const [preview,set]=useState<{input:string;lines:string[]}>()
  async function request(){
    wait(true)
    tell('')
    try{
      const api=new Api()
      if (!provider){
        const info=await api.call<{provider:string}>('assistant/suggest')
        if (!info.provider) throw Error()
        show(info.provider)
      } else {
        const response=await api.call<{text:string}>('assistant/suggest',{
          provider,text,allowExternalProcessing:true,locale:t('fa-IR','en'),
        })
        set({input:text,lines:modelLines(response.text)})
        show('')
      }
    }catch{
      show('')
      tell(t('مدل در دسترس نیست یا متن مبهم است. متن را ویرایش کن.','Model unavailable or unclear input. Edit the command.'))
    }finally{wait(false)}
  }
  if (!text.trim() || text.length>220 || /[\r\n\t]/.test(text)) return null
  return <div className="cloud-stack">
    {preview?.input===text ? <>
      <small>{t('هر بخش را بررسی کن. جایگزینی متن چیزی ثبت نمی‌کند.','Review each part. Replacing the text saves nothing.')}</small>
      <ol>{preview.lines.map((line,i)=><li key={i}><bdi>{line}</bdi></li>)}</ol>
      <button disabled={disabled} onClick={()=>{accept(preview.lines.join('\n'));set(undefined)}}>{t('جایگزینی متن','Replace text')}</button>
      <button onClick={()=>set(undefined)}>{t('لغو','Cancel')}</button>
    </> : <>
      {provider && <small>{t('فقط متن بالا به این سرویس خارجی فرستاده می‌شود و ممکن است آنجا نگهداری شود. اطلاعات حساس نفرست.',
        'Only the text above goes to this external provider. It may retain your text. Avoid sensitive data.')} <bdi>{provider}</bdi></small>}
      <button type="button" className="subtle" disabled={disabled||busy} onClick={request}>{provider
        ? t('فقط این بار ارسال کن','Send this time only')
        : t('تفکیک دستورها با مدل خارجی','Extract actions with external model')}</button>
      {provider && <button disabled={busy} onClick={()=>show('')}>{t('لغو','Cancel')}</button>}
      {message && <small role="status">{message}</small>}
    </>}
  </div>
}
