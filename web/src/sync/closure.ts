import type {Access,Api} from './cloud'

export const testOrigin=(origin:string)=>/^https:\/\/127\.0\.0\.1(:[0-9]{1,5})?$/.test(origin)
export const validCode=(value:string)=>value.length===43 && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)

export class RecoveryProof {
  #code=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=$/,'')
  get code(){return this.#code}
  matches(saved:string){return validCode(saved) && this.#code===saved}
  consume(saved:string){
    if(!this.matches(saved))throw Error('closure.proof')
    this.#code=''
  }
}

type Attempt={password:string;code:string} & (
  {kind:'close';proof:RecoveryProof;access:Access;confirmed:boolean} |
  {kind:'cancel';identifier:string}
)

// Call only under the account lock. Never retry a mutation, even after a timeout.
export async function exchangeClosure(origin:string,api:Api,attempt:Attempt,stop:()=>Promise<void>){
  const {password,code}=attempt
  if(!testOrigin(origin)||!validCode(code)||password.length<15||password.length>128)throw Error('closure.invalid')
  if(attempt.kind==='close'){
    if(!attempt.confirmed||!attempt.proof.matches(code))throw Error('closure.invalid')
    const caps=await api.call<{experimentalAccountSuspension?:boolean}>('capabilities')
    if(caps.experimentalAccountSuspension!==true)throw Error('closure.disabled')
    await api.verify(attempt.access)
    attempt.proof.consume(code)
    await stop()
    await api.call('auth/close',{password,code,confirm:true})
  }else{
    const id=attempt.identifier.trim()
    if(!id||id.length>254||(!id.includes('@')&&!/^[A-Za-z0-9_]{3,32}$/.test(id)))throw Error('closure.invalid')
    await api.call('auth/cancel-closure',{[id.includes('@')?'email':'username']:id,password,code})
  }
}
