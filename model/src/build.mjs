import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const [html,css,mark,code,viewer,model,assets]=await Promise.all([
 ...['index.html','main.css','brand.svg','main.js','viewer/dist/viewer.js'].map(file=>readFile(file,'utf8')),
 readFile('../Acrybit-Mini.glb','base64'),
 Promise.all(['duo','back','bottom','dock','side','free','front'].map(async k=>[k,'data:image/png;base64,'+await readFile('../renders/'+k+'.png','base64')]))
])
const bundle={model,...Object.fromEntries(assets)}
const built=html.replace('__MARK__',()=>mark).replace('__STYLE__',()=>css).replace('__CODE__',()=>code).replace('__VIEWER__',()=>viewer.replace(/<\/script/gi,'<\\/script')).replace('__BUNDLE__',()=>JSON.stringify(bundle))
await writeFile('../index.html',built,{mode:0o600})
await import('./exploded/build.mjs')
