'use strict'
const $=s=>document.querySelector(s), subjects=['Математика','Информатика'],types=['Занятие','Задание','Пробник','Освоение темы']
const escapeText=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const iso=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
const date=d=>d.split('-').reverse().join('.')
const from64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
function to64(bytes){
 let s=''
 for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.slice(i,i+8192))
 return btoa(s)
}
const keyFor=bytes=>crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
async function seal(data,key){
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const out=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(data)))
 const result=new Uint8Array(12+out.byteLength)
 result.set(iv);result.set(new Uint8Array(out),12)
 return to64(result)
}
async function read(record,key){
 const bytes=from64(record)
 const out=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12))
 return JSON.parse(new TextDecoder().decode(out))
}
async function unlock(code,records){
 if(!/^[A-Za-z0-9_-]{32}$/.test(code))return
 const key=await keyFor(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code)))
 for(const rec of records){
  try{return {data:await read(rec,key),key}}catch(e){if(e.name!=='OperationError')throw e}
 }
}
async function pack(data,key){
 const rows=await Promise.all(data.keys.map(async (k,i)=>seal({role:i%2?'parent':'student',family:data.families[i>>1]},await keyFor(from64(k)))))
 return [...rows,await seal(data,key)]
}
let state,key,teacher,student=0,subject=0,page=0,rev,version,dirty=false,session,timer,busy=false
const bridge=window.chrome?.webview
const desktop=!!bridge&&window.location.origin==='https://cabinet.invalid'
let blobId,notice='',reading=false,remoteBase,blocked=false
function requestGit(msg){
 return new Promise((resolve,reject)=>{
  function receive(e){
   bridge.removeEventListener('message',receive)
   const [id,data]=e.data.split('|')
   if(id==='error')reject(Error(data))
   else resolve({id,data})
  }
  bridge.addEventListener('message',receive)
  bridge.postMessage(msg)
 })
}
async function loadVault(){
 if(desktop){
  const res=await requestGit('read')
  blobId=res.id
  return JSON.parse(res.data)
 }
 const response=await fetch('./vault.json?min='+Math.floor(Date.now()/60000),{cache:'no-store',credentials:'omit'})
 if(!response.ok)throw Error()
 return response.json()
}
function syncLabel(){
 const el=$('#syncMessage')
 if(el)el.textContent=notice
}
async function publishNow(){
 if(!desktop||!teacher||!dirty||blocked||!state)return
 const token=session,submitted=state
 notice='Отправляем изменения…';syncLabel()
 try{
  const packed=await pack(submitted,key)
  if(token!==session)return
  const ids=[...new Set(submitted.families.flatMap(f=>f.items.flatMap(x=>(x.files||[]).map(file=>file.id))))]
  const result=await requestGit('save|'+blobId+'|'+JSON.stringify(packed)+'|'+ids.join(','))
  if(token!==session)return
  blobId=result.id;rev=submitted.rev;remoteBase=rev;dirty=false
  notice='Отправлено · Сайт обновится через несколько минут'
  try{localStorage.removeItem(draftKey)}catch{}
 }catch(e){
  if(token!==session)return
  blocked=e.message==='conflict'
  notice=blocked?'На сайте уже есть изменения. Черновик сохранён. Войдите заново и сравните версии.':e.message==='size'?'Архив слишком большой. Сократите объём записей.':'Сбой отправки. Черновик сохранён. Проверьте сеть и вход в GitHub, затем повторите.'
 }
 if(session===token)render()
}
async function retry(){
 if(busy||blocked)return
 busy=true
 try{await publishNow()}finally{busy=false}
}
async function refreshFamily(){
 if(reading||!state||teacher||desktop||document.hidden)return
 reading=true
 const token=session,previous=state,k=key
 try{
  const rows=await loadVault(),idx=(Number(previous.family.id)-1)*2+(previous.role==='parent'?1:0)
  const updated=await read(rows[idx],k)
  if(token!==session||updated.role!==previous.role||updated.family.id!==previous.family.id)return
  if(JSON.stringify(previous)!==JSON.stringify(updated)){
   state=updated;marks.clear();render()
   $('#fresh').textContent='Кабинет обновлён · '+new Date().toLocaleTimeString('ru-RU')
  }else if($('#fresh').dataset.offline){$('#fresh').textContent='Синхронизация восстановлена';delete $('#fresh').dataset.offline}
 }catch{if(token===session&&$('#fresh')){$('#fresh').textContent='Нет связи. Повторим через минуту.';$('#fresh').dataset.offline='1'}}
 finally{reading=false}
}
if(window.setInterval&&!desktop){
 window.setInterval(refreshFamily,60000)
 document.addEventListener('visibilitychange',refreshFamily)
}
const marks=new Set()
function mark(i){if(state.role!=='student')return;marks.has(i)?marks.delete(i):marks.add(i);render()}
const draftKey='ege-danila-teacher-v1',modal=$('#modal'),main=$('#workspace')
const family=()=>teacher?state.families[student]:state.family
const buttons=(choices,n,fn)=>choices.map((p,i)=>`<button class="${i===n?'on':''}" onclick="${fn}(${i})">${p}</button>`).join('')
const closeBtn='<button type="button" class="close" aria-label="Закрыть" onclick="modal.close()">×</button>'
function popup(title,body){
 modal.innerHTML=`<div class="row"><h2>${title}</h2>${closeBtn}</div>${body}`
 modal.showModal()
}
function resetTimer(){clearTimeout(timer);if(state)timer=setTimeout(logout,3600000)}
function logout(){
 if(desktop&&busy)return;notice='';blocked=false;clearTimeout(timer);marks.clear();session=null;state=key=null;dirty=busy=false;student=subject=page=0
 modal.close();modal.innerHTML=main.innerHTML=$('#nav').innerHTML=$('#role').textContent=''
 $('#portal').hidden=true;$('#login').hidden=false;$('#code').value=''
}
async function login(e){
 e.preventDefault()
 const button=$('#login button'),input=$('#code'),error=$('#error')
 button.disabled=true;error.textContent=''
 const token=session={}
 try{
  const result=await unlock(input.value.trim(),await loadVault())
  if(session!==token)return
  if(!result){error.textContent='Код не подошёл. Скопируйте его целиком.';return}
  input.value=''
  let data=result.data
  teacher=data.role==='teacher'
  if(desktop&&!teacher){error.textContent='Используйте код преподавателя.';return}
  if(teacher){
   remoteBase=rev=data.rev
   let stored
   try{stored=localStorage.getItem(draftKey)}catch{throw Error('storage')}
   if(stored){
    const draft=await read(stored,result.key)
    if(draft.data.rev===rev){localStorage.removeItem(draftKey)}else{
     if(draft.base===rev||confirm('На сайте другая версия. Открыть местный черновик вместо опубликованной версии?')){
      data=draft.data;dirty=true;remoteBase=draft.base;blocked=desktop&&remoteBase!==rev
     }
    }
   }
  }
  if(session!==token)return
  key=result.key;state=data;version=state.rev
  notice=blocked?'Конфликт версий. Здесь показан старый черновик только для чтения. Войдите заново и выберите версию сайта.':dirty?'Сохранён черновик · Отправьте его семьям':'Синхронизировано с GitHub'
  $('#role').textContent=teacher?'Данила':state.role==='parent'?'Родитель':'Ученик'
  render();$('#login').hidden=true;$('#portal').hidden=false;resetTimer()
 }catch(err){logout();error.textContent=err.message==='storage'?'Разрешите хранение черновиков в браузере.':desktop?'Не удалось получить данные. Проверьте интернет и доступ к GitHub.':'Не удалось открыть кабинет. Обновите страницу.'}
 finally{button.disabled=false}
}
async function save(change){
 if(blocked){alert(notice);return}
 if(busy||!teacher||!state){if(busy)alert('Дождитесь окончания отправки.');return}
 busy=true
 const token=session
 try{
  const next=structuredClone(state)
  change(next.families[student])
  next.rev=crypto.randomUUID()
  const record=await seal({base:rev,data:next},key)
  if(token!==session)return
  const old=localStorage.getItem(draftKey)
  if(old){
   const prev=await read(old,key)
   if(prev.data.rev!==version&&prev.data.rev!==rev&&prev.base===rev)throw Error('conflict')
  }
  if(token!==session)return
  localStorage.setItem(draftKey,record)
  state=next;version=next.rev;dirty=true;modal.close();render();if(desktop)await publishNow()
 }catch(err){alert(err.message==='conflict'?'Черновик изменён в другой вкладке. Войдите заново.':'Изменения не сохранены. Проверьте свободное место в браузере.')}
 finally{busy=false}
}
function go(n){if(desktop&&busy)return;page=n;render()}
function openStudent(n){if(desktop&&busy)return;student=n;subject=0;go(1)}
function switchSubject(n){subject=n;render()}
function list(f,type,s){
 return f.items.filter(x=>x.type===type&&(s===undefined||x.subject===s)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))
}
function upcoming(f,s){return list(f,0,s).filter(x=>x.date>=iso())}
function render(){
 draw()
 if(desktop&&teacher){
  const bar=document.createElement('div')
  bar.className='notice row';bar.innerHTML='<span id="syncMessage" role="status"></span>'+(dirty&&!blocked?'<button class="link" onclick="retry()">Отправить</button>':'')
  main.prepend(bar);syncLabel()
 }
}
function displayName(f){return f.displayName||''}
function pupilTitle(f){return displayName(f)?escapeText(displayName(f)):'Ученик № '+f.id}
function draw(){
 $('#nav').innerHTML=buttons(teacher?['Ученики','Кабинет',desktop?'Синхронизация':'Публикация']:['Обзор','Расписание','Задания','Прогресс'],page,'go')
 if(teacher&&page===0){
  const all=state.families.flatMap(f=>f.items)
  main.innerHTML=`<div class="row intro"><div><h1>Добрый день, Данила!</h1><small>Кабинет преподавателя · ${date(iso())}</small></div><button class="primary" onclick="go(2)">${desktop?'Синхронизация':dirty?'Опубликовать изменения':'Публикация'} →</button></div>
  <div class="summary">${[['Учеников',state.families.length],['Занятий сегодня',all.filter(x=>!x.type&&x.date===iso()).length],['Заданий в работе',all.filter(x=>x.type===1&&!x.checked).length]].map(([t,n])=>`<section><b>${n}</b><small>${t}</small></section>`).join('')}</div>
  <section><h2>Мои ученики</h2><small>Выберите номер семьи из списка кодов доступа.</small>
  ${state.families.map((f,i)=>{
   const next=upcoming(f)[0]
   return `<button class="pupil" onclick="openStudent(${i})"><span class="row"><span class="avatar">${escapeText(displayName(f).slice(0,1)||f.id)}</span><span><b>${pupilTitle(f)}</b><small>${f.grade} класс</small></span></span><small>${next?date(next.date)+' · '+next.time:'Нет занятий'}</small><small>Заданий в работе · ${list(f,1).filter(t=>!t.checked).length}</small><span class="link">Открыть ›</span></button>`
  }).join('')}</section>`
  return
 }
 if(teacher&&page===2){publication();return}
 const f=family()
 main.innerHTML=`<div class="row intro"><div><h1>${teacher||displayName(f)?pupilTitle(f):state.role==='parent'?'Кабинет родителя':'Мой кабинет'}</h1><small>${f.grade} класс${displayName(f)?"":" · Семья № "+f.id} · Подготовка к ЕГЭ</small></div>
 ${teacher?'<button class="primary" onclick="edit()">＋ Добавить запись</button>':''}</div>
 <div class="tools"><div class="tabs">${buttons(subjects,subject,'switchSubject')}</div>
 ${teacher?`<select aria-label="Класс" onchange="const g=Number(this.value);save(f=>f.grade=g)">${[5,6,7,8,9,10,11].map(g=>`<option value="${g}" ${g===f.grade?'selected':''}>${g} класс</option>`).join('')}</select><button class="link" onclick="go(2)">${desktop?'Синхронизация':dirty?'Черновик · Публикация':'Публикация'} →</button>`:''}</div>
 <div class="grid">${(teacher||!page?[0,1,2,3]:page===3?[2,3]:[page-1]).map(t=>block(f,t)).join('')}</div>
 <footer>${teacher?'Используйте номера учеников. Не вводите ФИО, контакты и другие персональные данные.':'<span id="fresh">Проверяем обновления каждую минуту.</span>'}</footer>`
}
function graph(records){
 const samples=records.slice(0,5).reverse()
 if(samples.length<2)return ''
 const dots=samples.map((x,i)=>[40+410*i/(samples.length-1),148-1.17*x.value])
 return `<svg class="chart" viewBox="0 0 490 185" role="img" aria-label="Последние баллы: ${samples.map(x=>x.value).join(', ')}">
 <path d="M25 31H465M25 90H465M25 148H465" stroke="#e2e8f4" stroke-dasharray="4 4"/>
 <polyline fill="none" stroke="#456aff" stroke-width="3" points="${dots.join(' ')}"/>
 ${dots.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="5" fill="#456aff"/><g text-anchor="middle" font-size="15"><text x="${x}" y="${y-11}" fill="#3556c8">${samples[i].value}</text><text x="${x}" y="174" fill="#5b6989">${date(samples[i].date).slice(0,5)}</text></g>`).join('')}</svg>`
}
function block(f,t){
 const titles=['Расписание','Домашние задания','Пробники ЕГЭ','Освоение тем']
 let arr=list(f,t,subject)
 if(t>=2)arr.reverse()
 if(!teacher&&!page&&!t)arr=upcoming(f,subject).slice(0,1)
 return `<section class="${!teacher&&[1,2].includes(page)?'wide':''}"><div class="row"><h2>${!teacher&&!page&&!t?'Ближайшее занятие':titles[t]}</h2>${teacher?`<button class="link" onclick="edit(-1,${t})">+ Добавить</button>`:''}</div>
 ${t===2?graph(arr):""}
 ${arr.map(x=>{
 const i=f.items.indexOf(x)
 return `<div class="item"><div class="icon ${subject?'code':''}">${t<2?(subject?'&lt;/&gt;':'√x'):x.value+(t===3?'%':'')}</div><div><strong>${escapeText(x.title)}</strong><small>${t===1?'До ':''}${date(x.date)} ${t===0?'· '+x.time:''} ${t===1&&x.checked?'· Выполнено':''}</small><p>${escapeText(x.note)}</p>${t===1?homeworkLinks(x,i):''}${state.role==='student'&&t===1&&!x.checked?`<button class="link" onclick="mark(${i})">${marks.has(i)?'✓ Готово · Отменить':'Отметить до выхода'}</button>`:''}${t>=2?`<div class="track"><div style="width:${x.value}%"></div></div>`:''}</div>${teacher?`<button class="link" onclick="edit(${i})">Изменить</button>`:''}</div>`
 }).join('')||'<p class="empty">Пока нет записей</p>'}</section>`
}
const formats=['pdf','png','jpg','jpeg','webp','docx','xlsx','pptx','txt','csv','py','sb3','zip']
function safeLink(text){
 if(!text)return ''
 try{const u=new URL(text);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}
 return ''
}
function homeworkLinks(x,i){
 const links=(x.files||[]).map((f,n)=>desktop?`<small>📎 ${escapeText(f.name)}</small>`:`<button type="button" class="link" onclick="downloadWork(${i},${n},this)">↓ ${escapeText(f.name)} · ${Math.ceil(f.size/1024)} КБ</button>`)
 for(const [field,title] of [['resource','Материалы задания'],['submitUrl','Сдать решение']]){
  const url=safeLink(x[field])
  if(url)links.push(desktop?`<small>${title} · ${escapeText(new URL(url).hostname)}</small>`:`<a href="${escapeText(url)}" target="_blank" rel="noopener noreferrer">${title} ↗</a>`)
 }
 return links.length?'<div class="files">'+links.join('')+'</div>':''
}
async function encodeWork(file){
 const raw=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12))
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},await keyFor(raw),await file.arrayBuffer())
 const bytes=new Uint8Array(12+cipher.byteLength)
 bytes.set(iv);bytes.set(new Uint8Array(cipher),12)
 const data=to64(bytes)
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))),n=>n.toString(16).padStart(2,'0')).join('')
 return {meta:{id,key:to64(raw),name:file.name,size:file.size},data}
}
async function decodeWork(file,data){
 const b=from64(data)
 return crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12)},await keyFor(from64(file.key)),b.subarray(12))
}
async function downloadWork(i,n,btn){
 const file=family().items[i].files[n],ctx=session
 btn.disabled=true
 try{
  if(!/^[a-f0-9]{64}$/.test(file.id))throw Error()
  const res=await fetch('./materials/'+file.id+'.bin',{credentials:'omit',redirect:'error'})
  if(!res.ok)throw Error()
  const bytes=await decodeWork(file,await res.text())
  if(ctx!==session||!btn.isConnected)return
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
  a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
 }catch{alert('Файл недоступен. Обновите страницу через минуту и попробуйте снова.')}
 finally{btn.disabled=false}
}
function attachmentFields(x){
 return `<fieldset id="materials"><legend>Материалы задания</legend><div id="attached"></div>
 ${desktop?`<label>Прикрепить файлы<input type="file" multiple name="uploads" accept="${formats.map(v=>'.'+v).join(',')}"></label><small>До 5 файлов, каждый до 10 МБ. PDF, изображения, документы, таблицы, код или ZIP.</small>`:'<small>Файлы с компьютера можно прикрепить в приложении преподавателя.</small>'}
 <label>Ссылка на материалы<input type="url" name="resource" placeholder="https://…" maxlength="1500" value="${escapeText(x.resource||'')}"></label>
 <label>Ссылка для сдачи решения<input type="url" name="submitUrl" placeholder="https://…" maxlength="1500" value="${escapeText(x.submitUrl||'')}"></label>
 <small>Для ответов укажите форму или папку, где ученик может загрузить работу без доступа к чужим файлам.</small>
 <p role="alert" class="danger" id="fileStatus"></p></fieldset>`
}

function edit(i=-1,type=0){
 if(desktop&&(busy||blocked)){alert(notice);return}
 if(!teacher)return
 const x=family().items[i]||{type,date:iso(),time:'17:00',title:'',note:'',value:0}
 popup(pupilTitle(family()),`<small>${subjects[subject]}</small>
 <form id="edit"><label>Тип записи<select name="kind">${types.map((s,t)=>`<option value="${t}" ${x.type===t?'selected':''}>${s}</option>`).join('')}</select></label>
 <label>Тема или название<input name="topic" required maxlength="100" value="${escapeText(x.title)}"></label>
 <label><span id="when"></span><input type="date" name="day" required value="${x.date}"></label>
 <label id="time">Начало занятия<input type="time" name="clock" value="${x.time||'17:00'}"></label>
 <label id="result"><span></span><input type="number" name="points" min="0" max="100" value="${x.value}"></label>
 <label>Задание или комментарий<textarea name="note" maxlength="2000">${escapeText(x.note)}</textarea></label>
 ${attachmentFields(x)}
 <label id="check"><input type="checkbox" name="checked" style="width:auto;display:inline" ${x.checked?'checked':''}> Выполнено</label>
 <div class="row"><button class="primary">Сохранить</button>${i>=0?'<button type="button" class="danger" id="remove">Удалить</button>':''}</div></form>`)
 const form=$('#edit'),fields=form.elements
 const files=[...(x.files||[])]
 function showFiles(){
  $('#attached').innerHTML=files.map((f,n)=>`<div class="row"><small>${escapeText(f.name)}</small><button type="button" class="danger" data-file="${n}">Убрать</button></div>`).join('')
 }
 $('#attached').onclick=e=>{if(e.target.dataset.file!==undefined){files.splice(+e.target.dataset.file,1);showFiles()}}
 showFiles()
 function update(){
  const t=+fields.kind.value
  $('#when').textContent=t===1?'Сдать до':'Дата'
  $('#time').hidden=t!==0;fields.clock.required=t===0
  $('#check').hidden=t!==1;$('#materials').hidden=$('#materials').disabled=t!==1
  $('#result').hidden=t<2;fields.points.required=t>=2
  $('#result span').textContent=t===2?'Балл ЕГЭ (0–100)':'Освоение темы (%)'
 }
 fields.kind.onchange=update;update()
 if(i>=0)$('#remove').onclick=()=>{if(confirm('Удалить запись?'))save(f=>f.items.splice(i,1))}
 form.onsubmit=async e=>{
  e.preventDefault()
  const t=Number(fields.kind.value)
  if(!fields.topic.value.trim()){fields.topic.focus();return}
  const record={subject,type:t,title:fields.topic.value.trim(),date:fields.day.value,time:t===0?fields.clock.value:'',note:fields.note.value.trim(),value:t>=2?+fields.points.value:0,checked:t===1&&fields.checked.checked}
  if(t===1){
   const status=$('#fileStatus'),chosen=Array.from(fields.uploads?.files||[])
   for(const name of ['resource','submitUrl']){
    const text=fields[name].value.trim()
    if(text&&!safeLink(text)){status.textContent='Используйте ссылку https:// без пароля.';return}
    if(text)record[name]=safeLink(text)
   }
   if(files.length+chosen.length>5){status.textContent='Можно прикрепить до 5 файлов.';return}
   for(const file of chosen){
    if(!file.size||file.size>10485760||!formats.includes(file.name.split('.').pop().toLowerCase())){
     status.textContent='Проверьте размер и формат файла '+file.name;return
    }
   }
   record.files=[...files]
   const ctx=session
   if(chosen.length){
    if(busy)return
    busy=true
    const controls=[...modal.querySelectorAll('button,input,textarea,select')]
    controls.forEach(el=>el.disabled=true)
    modal.oncancel=e=>e.preventDefault()
    try{
     for(const file of chosen){
      status.textContent='Шифрование файла '+file.name
      const {meta,data}=await encodeWork(file)
      await requestGit('file|'+meta.id+'|'+data)
      record.files.push(meta)
     }
    }catch{status.textContent='Не удалось прикрепить файл. Повторите попытку.';return}
    finally{busy=false;modal.oncancel=null;controls.forEach(el=>el.disabled=false)}
    if(ctx!==session)return
    status.textContent=''
   }
  }
  save(f=>{if(i===-1)f.items.push(record);else f.items[i]=record})
 }
}
function publication(){
 if(desktop){
  main.innerHTML='<h1>Синхронизация</h1><section style="margin-top:20px"><h2>Автоматическая отправка</h2><p>После сохранения приложение шифрует кабинеты и отправляет их в GitHub. Открытые кабинеты учеников и родителей проверяют обновления каждую минуту.</p><p class="notice">Дождитесь подтверждения отправки перед выходом. Компьютер можно выключить после отправки.</p><button class="link" onclick="go(0)">← К ученикам</button></section>'
  return
 }
 main.innerHTML=`<h1>Публикация</h1><p>Автоматическая отправка доступна в приложении преподавателя для Windows. В браузере изменения сохраняются отдельно.</p><p class="notice">${dirty?'Черновик сохранён в этом браузере. После публикации войдите заново для проверки.':'Открыта опубликованная версия.'}</p>
 <section><h2>Как передать изменения семьям</h2>
 <ol><li>Скачайте зашифрованный файл со всеми десятью кабинетами.</li>
 <li>Откройте <a href="https://github.com/vou1k/ege-danila/upload/main" target="_blank" rel="noopener noreferrer">загрузку в GitHub ↗</a>. Перетащите только файл <b>vault.json</b>. Если браузер добавил к названию цифру, сначала верните исходное имя.</li>
 <li>Нажмите <b>Commit changes</b> в ветке main. Через несколько минут обновите сайт и войдите снова.</li></ol>
 <button class="primary" id="download">Скачать vault.json</button><p id="message" role="status"></p></section>
 <footer>Коды доступа не загружайте. История зашифрованных версий останется в публичном репозитории. Редактируйте с одного устройства.</footer>`
 $('#download').onclick=async()=>{
  const token=session,btn=$('#download');btn.disabled=true
  try{
   const output=await pack(state,key)
   if(session!==token||!btn.isConnected)return
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([JSON.stringify(output)],{type:'application/json'}))
   a.download='vault.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
   $('#message').textContent='Теперь загрузите файл на GitHub.'
  }catch{if(btn.isConnected)$('#message').textContent='Ошибка выгрузки. Повторите попытку.'}
  finally{btn.disabled=false}
 }
}
$('#login form').onsubmit=login
$('#exit').onclick=logout
window.addEventListener('pagehide',logout)
for(const name of ['keydown','pointerdown'])window.addEventListener(name,resetTimer)
