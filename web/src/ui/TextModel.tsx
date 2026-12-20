import { useState } from 'react'
import { Api } from '../sync/cloud'

type Props={t:(fa:string,en:string)=>string;disabled:boolean;text:string;accept:(text:string)=>void}

export function TextModel({t,disabled,text,accept}:Props){
  const [provider,show]=useState('')
  const [busy,wait]=useState(false)
  const [message,tell]=useState('')
  const [preview,set]=useState<{input:string;result:string}>()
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
        set({input:text,result:response.text})
        show('')
      }
    }catch{
      show('')
      tell(t('مدل در دسترس نیست یا متن مبهم است. متن را ویرایش کن.','Model unavailable or unclear input. Edit the command.'))
    }finally{wait(false)}
  }
  if (!text.trim() || text.length>220) return null
  return <div className="cloud-stack">
    {preview?.input===text ? <>
      <small>{t('نتیجه را بررسی کن. جایگزینی متن چیزی ثبت نمی‌کند.','Review the label. Replacing the text saves nothing.')}</small>
      <bdi>{preview.result}</bdi>
      <button disabled={disabled} onClick={()=>{accept(preview.result);set(undefined)}}>{t('جایگزینی متن','Replace text')}</button>
      <button onClick={()=>set(undefined)}>{t('لغو','Cancel')}</button>
    </> : <>
      {provider && <small>{t('فقط متن بالا به این سرویس خارجی فرستاده می‌شود و ممکن است آنجا نگهداری شود. اطلاعات حساس نفرست.',
        'Only the text above goes to this external provider. It may retain your text. Avoid sensitive data.')} <bdi>{provider}</bdi></small>}
      <button type="button" className="subtle" disabled={disabled||busy} onClick={request}>{provider
        ? t('فقط این بار ارسال کن','Send this time only')
        : t('تشخیص نوع با مدل خارجی','Classify with external model')}</button>
      {provider && <button disabled={busy} onClick={()=>show('')}>{t('لغو','Cancel')}</button>}
      {message && <small role="status">{message}</small>}
    </>}
  </div>
}
