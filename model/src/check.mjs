import {chromium} from '../../frontend/node_modules/playwright-core/index.mjs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking','--disable-extensions']})
try{
const p=await browser.newPage({offline:true,viewport:{width:1380,height:970}})
const errors=[]
p.on('pageerror',e=>{errors.push(e.message);console.log(e.message.slice(0,140))})
p.on('console',e=>{if(e.type()==='error')console.log(e.text().slice(0,180))})
p.setDefaultTimeout(9000)
const ready=()=>p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].filter(i=>i.src).map(i=>i.decode()))})
const shoot=async (path,height=false)=>{await ready();await p.screenshot({path,fullPage:height})}
await p.goto(pathToFileURL('index.html').href)
await shoot('tmp/wide.png')
await p.click('#rotate')
await p.locator('canvas').waitFor()
await p.waitForTimeout(580)
await shoot('tmp/3d.png')
for(let [id,label] of [['back','背面'],['bottom','底部'],['reset','复位'],['free','隐藏底座']]){
 await p.getByRole('button',{name:label,exact:true}).last().click()
 await p.waitForTimeout(200)
 if(['back','bottom'].includes(id))await shoot('tmp/3d-'+id+'.png')
}
await p.keyboard.press('Escape')
await p.locator('canvas').waitFor({state:'detached'})
for(let i=0;i<7;i++) {
 const item=p.locator('#gallery button').nth(i)
 await item.click()
 assert.equal(await item.getAttribute('aria-pressed'),'true')
 await ready()
}
for(let i=0;i<3;i++){await p.locator('#choices button').nth(i).click();assert.ok((await p.textContent('#sum')).includes(['10.95','7.80','7.20'][i]))}
await p.setViewportSize({width:390,height:844});await p.reload();await p.evaluate(()=>window.scrollTo(0,0));await p.waitForTimeout(400);await shoot('tmp/mobile.png')
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390)
await p.click('#expand');await p.click('#close')
await p.click('.action')
await p.waitForURL('**/exploded.html')
await p.setViewportSize({width:1440,height:1000})
const target=pathToFileURL('exploded.html').href
for(let face of ['front','rear']){
 await p.goto(target+'?plate='+face);await shoot('renders/exploded-'+face+'.png',true)
}
await p.goto(target)
for(let face of ['front','rear']){
 await p.click('#'+face)
 for(let id=1;id<=9;id++){
  await p.locator('#annotations g[data-id="'+id+'"] rect').click()
  assert.equal(await p.locator('#num').textContent(),('0'+id).slice(-2))
  await ready()
 }
}
assert.deepEqual(errors,[])
console.log('Offline views, WebGL, dock toggle, thickness comparisons, mobile layout and all exploded part callouts passed.')
} finally {await browser.close()}
