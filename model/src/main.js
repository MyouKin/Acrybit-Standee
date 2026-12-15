const $=id=>document.getElementById(id)
const paths={
 layers:'M2 7 12 2 22 7 12 12Z M2 12l10 5 10-5M2 17l10 5 10-5',
 cube:'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10',
 left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',expand:'M9 4H4v5M15 4h5v5M4 15v5h5M15 20h5v-5',
 save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',close:'M5 5l14 14M5 19 19 5',arrow:'M4 12h15m-6-6 6 6-6 6',down:'M12 4v15m-6-6 6 6 6-6'
}
for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[el.dataset.icon]+'"/></svg>'
const shots=[
 ['duo','正背面','一体薄片，镜头齐平','玻璃与月白紫中框沿同一条圆角收边。后摄对准屏幕中心，黑色镜口嵌进月轨图案。',['左右边框','各约 1.48 mm','上边框','约 1.44 mm','镜头中心','距机顶 51.90 mm']],
 ['free','离座','提起立牌，可直接插线','立牌和底座可以各自收纳。机身只有一个底部 USB-C 供电口，既接受普通线缆，也接受底座上的公头。拔开后需要另接电源。',['插拔方向','竖直','外接供电','底部 USB-C','底座线材','固定线 · 长度示意']],
 ['bottom','底部','底边居中的 USB-C','母座横向居中，沿厚度方向向背盖偏 0.88 mm，给屏幕折返排线腾出空间。金属壳藏在圆角开口内，背面没有额外插座。',['外壳开口','9.40 × 3.60 mm','参考母座','GCT USB4500','下板厚度','0.80 mm']],
 ['dock','底座','从下方插入，向背后出线','竖直公头通过座内小板转向 90°。水平固定线从背面引出，末端为 USB-C 公头。柔软托肩分担立牌重量，减少插头受力。',['底座占地','57 × 34 mm','承托面高度','7.20 mm','公头露高','6.60 mm']],
 ['back','背面','月轨中心的镜头','金色轨迹绕开光路。摄像头在中部独立安装，镜头朝后用于采集背景，光窗齐平。伪透明效果仍需要视点校准与实拍验证。',['开孔直径','8.00 mm','相机','OV5647','背盖厚度','0.70 mm']],
 ['side','侧面','一条连续的侧边','背部没有主板台阶。显示屏与外壳合计占用 2.30 mm，留出 5.50 mm 给镜头和两块电路板。相机是继续压薄的主要限制。',['名义厚度','7.80 mm','上版厚度','10.95 mm','减薄比例','约 28.8%']],
 ['front','爆炸图','把主板拆到镜头两侧','两块板沿侧边以软排线相连。上部放核心板，下部接入屏幕、摄像头与电源。展示时后摄与背盖翻面，间距已拉开。',['上板','39 × 30 mm','下板','40 × 31 mm','核心板','25 × 25 mm']]
]
const schemes=[
 ['10.95','上一版',[.85,.75,8.55,.80],'原先的下部叠放','核心板、屏幕折返和后摄插座都集中在底部。为给双面器件让位，原方案先给中框预留了 8.55 mm。'],
 ['7.80','当前设计',[.85,.75,5.50,.70],'上下分板，镜头独占中部','相机高度决定中部空间，核心板和 USB-C 各占一端。当前余量仍需分给胶层、固定支架、屏幕公差和防压间隙。'],
 ['7.20','探索下限',[.70,.75,5.15,.60],'需要更薄的盖板与定制电路','玻璃减到 0.55 mm，背盖减到 0.60 mm。内腔比相机最大高度仅多 0.43 mm。需重新布置板件，评估芯片直贴、低矮接头及外壳抗弯，暂未验证。']
]
let current=0,cleanup,epoch=0
$('gallery').innerHTML=shots.map(([k,t],i)=>'<button data-id="'+i+'"><img alt="" src="'+bundle[k]+'">'+t+'</button>').join('')
$('insetBody').src=bundle.bottom;$('insetDock').src=bundle.dock
const focusShot=n=>{
 current=(n+shots.length)%shots.length
 const [k,t,title,copy,spec]=shots[current]
 $('photo').src=bundle[k];$('photo').alt='Acrybit Mini · '+t
 $('photo').className=(k==='front'||k==='free' || k==='duo' || k==='back'||k==='side')?'full':''
 $('view').textContent=t
 $('step').textContent='0'+(current+1)+' / 0'+shots.length
 $('title').textContent=title;$('copy').textContent=copy
 $('spec').innerHTML=spec.map((x,i)=>i%2?'<strong>'+x+'</strong>':'<span>'+x+'</span>').join('')
 $('save').href=bundle[k];$('save').download='Acrybit-Mini-'+k+'.png'
 document.querySelectorAll('#gallery button').forEach((button,i)=>{
  button.setAttribute('aria-pressed',String(i===current))
  if(i===current&&$('gallery').scrollWidth>$('gallery').clientWidth)$('gallery').scrollLeft=button.offsetLeft-$('gallery').clientWidth/2
 })
}
$('before').onclick=()=>focusShot(current-1);$('after').onclick=()=>focusShot(current+1)
$('gallery').onclick=e=>{const b=e.target.closest('button');if(b)focusShot(Number(b.dataset.id))}
document.querySelectorAll('[data-show]').forEach(btn=>btn.onclick=()=>{
 focusShot(shots.findIndex(s=>s[0]===btn.dataset.show))
 if($('gallery').getBoundingClientRect().top<0||matchMedia('(max-width:930px)').matches)window.scrollTo({top:0,behavior:'smooth'})
})
$('choices').innerHTML=schemes.map(([t,name],i)=>'<button data-n="'+i+'"><b>'+t+' mm</b>'+name+'</button>').join('')
function compare(i){
 const [t,name,layers,title,note]=schemes[i]
 $('scheme').textContent=title;$('reason').textContent=note
 $('stack').innerHTML=layers.map(w=>'<i style="width:'+w/10.95*99.3+'%" title="'+w.toFixed(2)+' mm"></i>').join('')
 $('sum').textContent=layers.map(w=>w.toFixed(2)).join(' + ')+' = '+t+' mm'
 for(const btn of $('choices').children)btn.setAttribute('aria-pressed',Number(btn.dataset.n)===i)
}
$('choices').onclick=e=>{const b=e.target.closest('button');if(b)compare(Number(b.dataset.n))}
function open(title){
 $('modalTitle').textContent=title
 $('space').replaceChildren()
 $('space').className=''
 $('modal').showModal()
}
function picture(){
 const img=new Image()
 img.alt=$('photo').alt;img.src=$('photo').src
 img.onclick=()=>img.classList.toggle('zoom')
 $('space').append(img)
}
$('photo').onclick=$('expand').onclick=()=>{open($('photo').alt);picture()}
$('rotate').onclick=async()=>{
 const ticket=++epoch
 open('Mini　/　三维查看')
 try{
   const done=await window.openAcrybit3d($('space'),bundle.model)
   if(ticket!==epoch||!$('modal').open)done()
   else cleanup=done
 }catch(err){
   if(ticket!==epoch)return
   $('space').className='fallback'
   $('space').innerHTML='<p>当前浏览器无法加载三维视图，已切换到静态渲染。可在支持 WebGL 2 的浏览器中重试。</p>'
   picture()
 }
}
$('modal').onclose=()=>{epoch++;cleanup?.();cleanup=null;$('space').replaceChildren()}
$('close').onclick=()=>$('modal').close()
document.addEventListener('keydown',e=>{
 if($('modal').open)return
 if(e.key==='ArrowLeft')focusShot(current-1)
 if(e.key==='ArrowRight')focusShot(current+1)
})
focusShot(0);compare(1)
