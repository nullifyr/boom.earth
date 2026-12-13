// Run as a CloakBrowser js.run function against the local synthetic build only.
export default async function checkVisitor(page) {
  if (new URL(page.url()).hostname!=='127.0.0.1') throw Error('Local fixture only')
  const log=[], errors=[]
  const onError=e=>errors.push(e.message)
  page.on('pageerror',onError)
  const sample=await page.evaluate(async()=>{
    const head=await (await fetch('/observations/latest.json')).json()
    if (head.kind!=='synthetic') throw Error('Requires fabricated data')
    const packet=await (await fetch('/observations/'+head.snapshot+'.json')).json()
    const day=packet.days.at(-1)
    const original=day.events[0]
    const at=Date.now()-30000, local=new Date(at-7*3600000).toISOString().slice(0,10)
    const start=Date.parse(local+'T07:00:00Z')
    const toHash=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),n=>n.toString(16).padStart(2,'0')).join('')
    const files={}
    const put=async obj=>{const raw=JSON.stringify(obj), id=await toHash(raw);files[id]=raw;return id}
    const revision=async(events)=>put({...packet,days:[{...day,day:local,start:new Date(start).toISOString(),
      end:new Date(start+86400000).toISOString(),status:'preliminary',coverage:null,events}]})
    const event={...original,t_utc:new Date(at).toISOString(),id:'a'.repeat(64),verdict:'likely_boom'}
    const changed={...event,id:'b'.repeat(64),verdict:'sonic_boom'}
    const empty=await revision([]), first=await revision([event]), best=await revision([changed])
    const index=await put({days:{[local]:best},events:{[changed.id]:best},retired:[event.id],successors:{[event.id]:[changed.id]}})
    return {head,empty,first,best,index,files}
  })
  let revision=20, state='waiting', matched=sample.empty, stage='', offline=false, expired=false
  const route=async r=>{
    const path=new URL(r.request().url()).pathname
    if (path.endsWith('/latest.json')){
      if(offline) return r.abort()
      const at=Date.now(), stamp=n=>new Date(at+n*1000).toISOString()
      const through=state==='waiting'?stamp(-600):stamp(0)
      const status={state,issued:stamp(-20),expires:stamp(1800),nextCheck:expired?stamp(-1):stamp(360),
        observationsThrough:through,analyzedThrough:through,windows:{},stages:stage?[{label:stage,completed:stamp(-1)}]:[]}
      return r.fulfill({json:{...sample.head,index:matched===sample.best?sample.index:sample.head.index,revision,snapshot:matched,status}})
    }
    const key=path.split('/').at(-1).slice(0,-5)
    if(sample.files[key]) return r.fulfill({contentType:'application/json',body:sample.files[key]})
    return r.continue()
  }
  const wait=async expected=>{
    await page.waitForFunction(t=>document.body.innerText.includes(t),expected,{timeout:8000})
    log.push(expected)
  }
  const update=async (s,event,pass,expected)=>{
    state=s;matched=event;stage=pass;revision++
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    await wait(expected)
  }
  await page.route('**/observations/*',route)
  try {
    await page.reload({waitUntil:'domcontentloaded'})
    await wait('SIMULATED')
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(_,fail)=>fail({code:1})}})
      Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Use my location').click()
    })
    await wait('Location unavailable')
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Tucson').click())
    await wait('Just heard a boom?')
    await wait('Next check in')
    expired=true
    await update('waiting',sample.empty,'','Updates are delayed')
    expired=false
    await update('preliminary',sample.empty,'first','No match yet')
    await update('closed',sample.empty,'best','No matching event detected')
    await update('gap',sample.empty,'','Too few recordings')
    await update('preliminary',sample.first,'first','Inspect this match')
    await update('preliminary',sample.first,'more','More stations')
    await page.waitForFunction(()=>document.querySelectorAll('[role=status] p').length>0,undefined,{timeout:3000})
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Inspect this match').click())
    await wait('Likely boom')
    await update('closed',sample.best,'best','View updated interpretation')
    const previous=await page.locator('h2').first().innerText()
    if(previous!=='Likely boom') throw Error('Replay replaced')
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('View updated interpretation')).click())
    await wait('Sonic boom')
    await page.keyboard.press('Escape')
    await wait('Best available estimate')
    offline=true
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    await wait('Retry update')
    if(errors.length) throw Error(errors.join(','))
    return log
  } catch(err){
    return {log,errors,example:await page.evaluate(()=>document.body.innerText.slice(-1050)),error:String(err)}
  } finally {
    await page.unroute('**/observations/*',route)
    page.off('pageerror',onError)
  }
}
