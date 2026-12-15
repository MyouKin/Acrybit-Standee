import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from "node:url"
process.chdir(fileURLToPath(new URL(".",import.meta.url)))
import {parts,originals} from './parts.mjs'
const [html,css,script,mark,assets]=await Promise.all([
 ...['index.html','style.css','page.js','../brand.svg'].map(f=>readFile(f,'utf8')),
 Promise.all(['front','rear',...parts.map(p=>'part'+p.id),...Object.keys(originals)].map(async key=>{
 const raw=key in originals
 const ext=raw&&!['chip','pcb'].includes(key)?'jpg':'png'
 const buffer=await readFile((raw?'../../assets/ref/':'../../renders/')+key+'.'+ext)
 return [key,'data:image/'+(ext==='jpg'?'jpeg':'png')+';base64,'+buffer.toString('base64')]
 }))])
const brand=mark+' Acrybit'
const built=html.replaceAll('__BRAND__',brand).replace('__PLATELOGO__',brand.replaceAll('purple','purpleB')).replace('__CSS__',()=>css).replace('__SCRIPT__',()=>script).replace('__DATA__',()=>JSON.stringify({parts,originals,assets:Object.fromEntries(assets)}))
await writeFile('../../exploded.html',built,{mode:0o600})
