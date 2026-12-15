import {chromium} from '../../frontend/node_modules/playwright-core/index.mjs'
import {pathToFileURL} from 'node:url'
const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--disable-gpu','--disable-background-networking']})
try{
const p=await b.newPage({viewport:{width:1392,height:896},offline:true})
await p.goto(pathToFileURL('index.html').href)
await p.addStyleTag({content:`
body{background:white}
header{padding:0 34px;gap:20px;height:88px;border:0}
header b{font-size:21px}
header span:last-child{margin-left:auto;color:#747087;letter-spacing:1.2px}
section{display:grid;grid-template-columns:850px 458px;gap:16px;margin:0 34px}
figure{position:relative;margin:0;overflow:hidden;border-radius:17px;background:#dedee9}
article{display:grid;grid-template-rows:349px 349px;gap:16px}
img{display:block;width:100%;height:100%;object-fit:cover}
figcaption{position:absolute;bottom:14px;left:16px;padding:6px 14px;border-radius:40px;font-size:14px;color:#39394e;background:#fffffff2;font-weight:550}
.footline{height:93px;display:flex;justify-content:space-between;align-items:center;font-size:17px;margin:0 38px;color:#4a475d}
.footline b{color:#242438;font-size:21px}.footline span:last-child{font-size:14px;color:#6b677d}
`})
await p.evaluate(()=>{
 const header=document.querySelector('.logo').outerHTML
 document.body.innerHTML='<header>'+header+'<span class="bar"></span><b>Mini</b><span>4.39″ AMOLED　 /　 月白紫　 /　 02</span></header><section><figure><img src="renders/duo.png"></figure><article><figure><img src="renders/bottom.png"><figcaption>底部 USB-C 母座</figcaption></figure><figure><img src="renders/dock.png"><figcaption>独立底座 · 90° 后出线</figcaption></figure></article></section><div class="footline"><b>50.33 × 104.75 × 7.80 mm</b><span>中置后摄　 ·　 平整背盖　 ·　 上下分板</span><span>工业设计原型　 /　 尺寸为设计目标</span></div>'
})
await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))})
await p.screenshot({path:'Acrybit-Mini.png',fullPage:true})
}finally{await b.close()}
