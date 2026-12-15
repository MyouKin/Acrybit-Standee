const $=s=>document.getElementById(s)
const {parts,assets,originals}=data
const paths={download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',pin:'M5 3h14l3 9-3 9H5L2 12z M9 12h6',prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',close:'M5 5l14 14M5 19 19 5',more:'M5 12h14M12 5v14',plus:'M5 12h14M12 5v14',minus:'M5 12h14',out:'M6 18 18 6M7 6h11v11'}
function svg(key,size=17){return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>'}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=svg(el.dataset.icon))
const plate=new URLSearchParams(location.search).get('plate')
const no=id=>String(id).padStart(2,'0')
let face=plate==='rear'?'rear':'front',active=6,show=true,ref=0
if(plate)document.body.classList.add('plate')
const coords={
 front:[[10,18,10.2,32],[25,13,25.5,27.6],[41,8,41.5,21.5],[54,54,54,41],[69.5,81,68,70],[77,27,78.3,38.8],[88.8,76,89.8,64],[64,93,54.5,90.5],[58,5.8,57.7,15]],
 rear:[[10,82,10,66],[25,86,25.5,69],[41,6.3,41.6,16],[53,56,53.6,43],[68,92,67,80],[77.2,25,78.7,56],[90,19,89.8,32],[34,95,40,90],[58,8,57.7,21]]
}
const targets={
 front:[[3,29,14,63],[19,25,13,63],[34,19,15,65],[51,25,8,19],[62,19,12,55],[76,36,5,22],[83,4,14,64],[37,84,20,11],[54,10,8,14]],
 rear:[[3,4,14,64],[19,10,13,63],[34,14,15,65],[49,29,8,18],[62,29,12,56],[76,55,5,22],[83,29,14,64],[37,83,20,11],[54,16,9,12]]
}
const messages={front:'为展示外观，后摄和背盖翻面。部件间距已拉开，底座位于机身下方。',rear:'从背面看装配方向。屏幕排线朝上折回，15 针相机座位于载板背面。'}
function overlay(selected,mini){
 let groups=parts.map(p=>{
  const [a,b,x,y]=coords[face][p.id-1].map((v,i)=>v*[18.6,12,18.6,12][i%2])
  const on=p.id===selected, c=p.real?'#265c58':'#67518a',w=mini?92:(p.id===2?202:52+p.short.length*32+23), h=mini?86:64
  const bg=on?'#5943ac':'#ffffff',t=on?'white':'#242638',num=on?'#fff':c
  const dx=(Math.abs(x-a)>Math.abs(y-b)?Math.sign(x-a)*w*.5:0)
  const side=(p.id===8&&face==='front');const edge=(side? a-w/2+5:a),elbow=side?x:b+(y-b)*.60
  const lead=side?'M'+edge+' '+b+' L'+x+' '+y:'M'+a+' '+b+' V'+elbow+' L'+x+' '+y
  return '<g data-id="'+p.id+'"><path d="'+lead+'" fill="none" stroke="'+c+'" stroke-width="2.2"/><circle cx="'+x+'" cy="'+y+'" r="6" fill="'+c+'" stroke="white" stroke-width="3"/><g transform="translate('+a+' '+b+')"><rect x="'+(-w/2)+'" y="'+(-h/2)+'" width="'+w+'" height="'+h+'" rx="'+h*.5+'" fill="'+bg+'" stroke="'+(on?'#5943ac':'#e4e3ef')+'" stroke-width="1.4"/><text x="'+(mini?0:-w/2+37)+'" y="'+(mini?15:10)+'" fill="'+num+'" font-family="Arial,sans-serif" font-size="'+(mini?46:29)+'" text-anchor="middle" font-weight="700">'+no(p.id)+'</text>'+(mini?'':'<text x="23" y="10" font-size="28" font-weight="600" font-family="Noto Sans CJK SC,Microsoft YaHei,sans-serif" fill="'+t+'" text-anchor="middle">'+p.short+'</text>')+'</g></g>'
 }).join('')
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1860" height="1200" viewBox="0 0 1860 1200">'+groups+'</svg>'
}
function titleImage(key,label,caption,source){
 return '<button class="shot" data-image="'+key+'" aria-label="放大'+label+'" title="'+label+'"><img alt="'+label+'" src="'+assets[key]+'">'+svg('expand')+'<span>'+caption+'</span></button>'
}
function drawPins(){
 $('annotations').innerHTML=overlay(plate?0:active,!plate&&$('scene').clientWidth<720)
 $('annotations').hidden=!show
}
function choose(id){
 active=id;ref=0
 document.querySelectorAll('#directory button').forEach((el,i)=>el.setAttribute('aria-pressed',id===i+1))
 const p=parts[id-1]
 $('num').textContent=no(id)
 $('direction').className=p.real?'real':''
 $('type').textContent=p.real?'现有型号':'定制概念'
 for(const name of ['title','dim','fact','risk','model'])$(name).textContent=name==='dim'?p.size:p[name]
 $('links').innerHTML=p.links.map(([label,url])=>'<a href="'+url+'" target="_blank" rel="noreferrer">'+label+svg('out',13)+'</a>').join('')
 compare()
 drawPins()
}
function compare(){
 const p=parts[active-1],img=p.pics[ref]
 $('pair').innerHTML=titleImage('part'+active,p.close,'渲染近景')+(img?titleImage(img[0],img[1],img[1]):'')
 $('variants').innerHTML=p.pics.length>1?p.pics.map(([,text],i)=>'<button aria-pressed="'+(i===ref)+'" data-ref="'+i+'">'+text+'</button>').join(''):''
}
function orient(name){
 face=name
 $('hero').src=assets[face]
 $('orient').textContent=messages[face]
 for(const f of ['front','rear'])$(f).setAttribute('aria-pressed',f===face)
 $('targets').innerHTML=targets[face].map(([x,y,w,h],i)=>'<button tabindex="-1" aria-label="'+parts[i].title+'" title="'+parts[i].title+'" data-id="'+(i+1)+'" style="left:'+x+'%;top:'+y+'%;width:'+w+'%;height:'+h+'%"></button>').join('')
 drawPins()
}
$('directory').innerHTML=parts.map(p=>'<button data-id="'+p.id+'" class="'+(p.real?'real':'')+'"><i>'+no(p.id)+'</i>'+p.short+'</button>').join('')
$('front').onclick=()=>orient('front')
$('rear').onclick=()=>orient('rear')
$('labels').onclick=()=>{show=!show;$('labels').setAttribute('aria-pressed',show);$('labelTxt').textContent=show?'隐藏标注':'显示标注';drawPins()}
$('prev').onclick=()=>choose((active+7)%9+1)
$('next').onclick=()=>choose(active%9+1)
$('variants').onclick=e=>{if(e.target.dataset.ref){ref=+e.target.dataset.ref;compare()}}
for(const el of [$('directory'),$('scene')])el.onclick=e=>{const btn=e.target.closest('[data-id]');if(btn)choose(+btn.dataset.id)}
$('pair').onclick=e=>{
 const key=e.target.closest('[data-image]')?.dataset.image
 if(key)display(key,parts[active-1].short+' · '+(originals[key]?parts[active-1].pics[ref][1]:parts[active-1].close))
}
$('zoomAll').onclick=()=>display(face,face==='front'?'正向爆炸图':'背向爆炸图')
window.addEventListener('resize',drawPins)
let zoom=1,dx=0,dy=0,drag
function transform(z){
 zoom=Math.max(1,Math.min(6,z))
 let x=$('pan').clientWidth*(zoom-1)*.5,y=$('pan').clientHeight*(zoom-1)*.5
 dx=Math.max(-x,Math.min(x,dx));dy=Math.max(-y,Math.min(y,dy))
 $('reset').textContent=Math.round(zoom*100)+'%'
 $('large').style.transform='translate('+dx+'px,'+dy+'px) scale('+zoom+')'
}
function display(key,label){
 $('viewTitle').textContent=label
 $('reference').hidden=!originals[key]
 $('reference').href=originals[key]||'#'
 $('large').src=assets[key]
 $('large').alt=label
 $('viewer').showModal()
 transform(1)
}
$('close').onclick=()=>$('viewer').close()
$('more').onclick=()=>transform(zoom*1.45)
$('less').onclick=()=>transform(zoom/1.45)
$('reset').onclick=()=>transform(1)
$('pan').ondblclick=()=>transform(zoom>1?1:2)
$('pan').onwheel=e=>{e.preventDefault();transform(zoom*Math.exp(-e.deltaY/500))}
$('pan').onpointerdown=e=>{drag=[e.clientX-dx,e.clientY-dy];$('pan').setPointerCapture(e.pointerId)}
$('pan').onpointermove=e=>{if(drag){dx=e.clientX-drag[0];dy=e.clientY-drag[1];transform(zoom)}}
$('pan').onlostpointercapture=()=>drag=null
document.onkeydown=e=>{if(!$('viewer').open){if(e.key==='ArrowRight')$('next').click();if(e.key==='ArrowLeft')$('prev').click()}}
$('print').onclick=async()=>{
 const c=document.createElement('canvas')
 c.width=1860;c.height=1300
 const g=c.getContext('2d')
 g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height)
 const over=new Image();over.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(overlay(0,false))
 await Promise.all([$('hero').decode(),over.decode()])
 g.drawImage($('hero'),0,0);g.drawImage(over,0,0)
 g.fillStyle='#282440';g.font='bold 32px sans-serif';g.fillText('Acrybit Mini  /  '+(face==='front'?'正向':'背向')+'拆解',54,1260)
 g.fillStyle='#5b5976';g.font='27px sans-serif';g.fillText(messages[face]+'  ·  工业设计概念',500,1260)
 const a=document.createElement('a')
 a.download='Acrybit-Mini-'+face+'.png';a.href=c.toDataURL();a.click()
}
orient(face);choose(active)
if(plate){
 $('plateId').textContent=face==='front'?'数字立牌  /  部件拆解':'数字立牌  /  背面装配方向'
 const list=face==='front'?[[4,'ESP32-P4 + C6','OSPTEK 核心板<br>25 × 25 mm'],[6,'OV5647 中置后摄','微雪 20869 · 35 mm 软排线<br>镜头 8.5 × 8.5 × 4.52 mm'],[7,'月轨光窗','背盖 0.7 mm · 开孔 Ø8 mm<br>光轴对齐显示区中心']]:[[2,'屏幕折返排线','柯达科 KD043OLEDN001<br>屏体厚 0.75 mm，不含排线'],[5,'载板背面','上板 39 × 30 · 下板 40 × 31 mm<br>后摄座 15 针，间距 1 mm'],[8,'USB-C 转向底座','57 × 34 mm · 托面高 7.2 mm<br>竖插公头，后侧水平出线']]
 $('plateFoot').innerHTML=list.map(([id,title,line])=>'<section><img src="'+assets['part'+id]+'"><div><b>'+title+'</b>'+line+'</div></section>').join('')
 let bar=document.createElement('div');bar.className='bar'
 bar.innerHTML='<span>'+messages[face]+' &nbsp; · &nbsp; 机身暂按 7.80 mm 等厚预留，装配待验证。</span>'+document.querySelector('.key').outerHTML
 $('plateFoot').before(bar)
}
