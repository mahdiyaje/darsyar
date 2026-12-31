const STORE='darsyar_school_v2';
const seed={admins:[{id:'a1',name:'مدیر سامانه',username:'admin',password:'1234'}],students:[{id:'s1',first:'آرمان',last:'رضایی',grade:'ششم',className:'ششم الف',username:'student',password:'1234',responsibilities:[]},{id:'s2',first:'هستی',last:'محمدی',grade:'ششم',className:'ششم ب',username:'student2',password:'1234',responsibilities:[]},{id:'s3',first:'پارسا',last:'کریمی',grade:'ششم',className:'ششم الف',username:'student3',password:'1234',responsibilities:[]}],teachers:[],classes:[{id:'c1',name:'ششم الف',teacher:''},{id:'c2',name:'ششم ب',teacher:''}],parents:[{id:'p1',name:'والد نمونه',username:'parent',password:'1234',studentIds:['s1','s2']}],grades:[],tasks:[],messages:[],responsibilities:[],discipline:[],leagueTables:[],leagueMatches:[],prayerPlan:[],events:[],studyLogs:[],attendance:[],announcements:[]};
let db=load(),me=null,role='',section='داشبورد',activeChat='';
function load(){try{let x=JSON.parse(localStorage.getItem(STORE));if(!x)return structuredClone(seed);let d={...structuredClone(seed),...x,admins:x.admins||structuredClone(seed.admins)};d.teachers=(d.teachers||[]).filter(t=>!(t.id==='t1'&&t.username==='teacher'&&t.name==='خانم احمدی'));if(d.classes)d.classes.forEach(k=>{if(k.teacher==='خانم احمدی')k.teacher=''});return d}catch{return structuredClone(seed)}}
function save(){cacheLocal();scheduleSync()}
const $=id=>document.getElementById(id),id=()=>crypto.randomUUID(),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function users(){return [...db.admins.map(x=>({...x,role:'مدیر'})),...db.teachers.map(x=>({...x,role:'معلم'})),...db.students.map(x=>({...x,name:x.first+' '+x.last,role:'دانش‌آموز'})),...db.parents.map(x=>({...x,role:'والدین'}))]}
const CFG=window.DARS_YAR_CONFIG||{},TOKEN_KEY='darsyar_cloud_token';
const COLLS=['admins','students','teachers','classes','parents','grades','tasks','messages','responsibilities','discipline','leagueTables','leagueMatches','prayerPlan','events','studyLogs','attendance','announcements'];
let sessionToken=localStorage.getItem(TOKEN_KEY)||'',lastSyncedDb=null,serverVersion=0,syncTimer=null,syncInFlight=false,syncAgain=false,pollTimer=null,syncBadgeState='online',loginBusy=false;
const uploadedFiles=new WeakMap();
function configReady(){return !!(CFG.SUPABASE_URL&&CFG.SUPABASE_ANON_KEY&&!String(CFG.SUPABASE_URL).includes('YOUR_')&&!String(CFG.SUPABASE_URL).includes('your-project'))}
async function rpc(fn,params){
  if(!configReady())throw new Error('CONFIG_MISSING');
  const key=String(CFG.SUPABASE_ANON_KEY||'');
  const headers={'apikey':key,'Content-Type':'application/json'};
  if(key.startsWith('eyJ'))headers['Authorization']='Bearer '+key;
  const ctrl=new AbortController();
  const timer=setTimeout(()=>ctrl.abort(),fn==='app_upload_file'?60000:25000);
  try{
    const res=await fetch(String(CFG.SUPABASE_URL).replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',headers,body:JSON.stringify(params||{}),signal:ctrl.signal});
    let data=null;try{data=await res.json()}catch(e){}
    if(!res.ok){const msg=(data&&(data.message||data.error||data.hint))||('HTTP '+res.status);const err=new Error(String(msg));err.status=res.status;throw err}
    return data;
  }finally{clearTimeout(timer)}
}
function canon(v){if(Array.isArray(v))return '['+v.map(canon).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';return JSON.stringify(v===undefined?null:v)}
function ensureIds(d){for(const k of COLLS){if(!Array.isArray(d[k]))d[k]=[];d[k].forEach(x=>{if(x&&typeof x==='object'&&(x.id===undefined||x.id===null||x.id===''))x.id=id()})}}
function stripPasswordsInPlace(d){['admins','students','teachers','parents'].forEach(k=>{(d[k]||[]).forEach(x=>{if(x&&typeof x==='object')delete x.password})})}
function computeDelta(a,b){
  ensureIds(b);const ops=[];
  for(const k of COLLS){
    const oa=(a&&Array.isArray(a[k]))?a[k]:[],na=(b&&Array.isArray(b[k]))?b[k]:[];
    const om=new Map(oa.map(x=>[String(x.id),x])),nm=new Map(na.map(x=>[String(x.id),x]));
    for(const [oid] of om)if(!nm.has(oid))ops.push({op:'remove',coll:k,id:oid});
    for(const [nid,n] of nm){
      const old=om.get(nid);
      if(!old)ops.push({op:'add',coll:k,id:nid,item:structuredClone(n)});
      else if(canon(old)!==canon(n))ops.push({op:'update',coll:k,id:nid,item:structuredClone(n)});
    }
  }
  return ops;
}
function applyDelta(base,ops){
  const out=structuredClone(base||{});
  for(const k of COLLS)if(!Array.isArray(out[k]))out[k]=[];
  for(const op of ops){
    const arr=out[op.coll];if(!Array.isArray(arr))continue;
    const clean=o=>structuredClone(o);
    if(op.op==='add'){const item=clean(op.item),idx=arr.findIndex(x=>String(x.id)===String(op.id));if(idx>=0)arr[idx]=item;else arr.push(item)}
    else if(op.op==='update'){const idx=arr.findIndex(x=>String(x.id)===String(op.id));if(idx>=0)arr[idx]=clean(op.item)}
    else if(op.op==='remove'){out[op.coll]=arr.filter(x=>String(x.id)!==String(op.id))}
  }
  return out;
}
function cacheLocal(){try{localStorage.setItem(STORE,JSON.stringify(lastSyncedDb||{}))}catch(e){}}
async function uploadPendingFiles(target){
  const holders=[];
  (target.tasks||[]).forEach(t=>{if(t.file)holders.push([t,'file',t.file]);(t.submissions||[]).forEach(s=>{if(s.file)holders.push([s,'file',s.file])})});
  (target.messages||[]).forEach(m=>{if(m.file)holders.push([m,'file',m.file])});
  for(const [obj,key,f] of holders){
    if(!f||!f.data||f.id)continue;
    let meta=uploadedFiles.get(f);
    if(!meta){
      meta=await rpc('app_upload_file',{p_token:sessionToken,p_name:f.name||'file',p_mime:f.type||'application/octet-stream',p_data:f.data});
      uploadedFiles.set(f,meta);
    }
    obj[key]=meta;
  }
}
function refreshMe(){
  if(!me)return false;
  const pools=[['admins','مدیر'],['teachers','معلم'],['students','دانش‌آموز'],['parents','والدین']];
  for(const [arr,r] of pools){
    const f=(db[arr]||[]).find(x=>x.id===me.id);
    if(f){me={...f,role:r,name:r==='دانش‌آموز'?(f.first+' '+f.last):f.name,studentIds:f.studentIds||[],responsibilities:f.responsibilities||[]};role=r;return true}
  }
  return false;
}
function shouldDeferRender(){
  if(!me)return true;
  const c=$('content'),ae=document.activeElement;
  if(c&&ae&&c.contains(ae)&&ae.matches&&ae.matches('input,textarea,select')&&!['checkbox','radio','button'].includes(ae.type))return true;
  if([...document.querySelectorAll('#content input[type=file]')].some(i=>i.files&&i.files.length))return true;
  const ta=document.querySelector('#sendMsg textarea');
  if(ta&&ta.value.trim())return true;
  return false;
}
function updateSyncBadge(st){
  syncBadgeState=st;
  if(!me||$('dashboardView').classList.contains('hidden'))return;
  const tb=document.querySelector('#dashboardView .topbar');
  if(!tb)return;
  let b=$('syncBadge');
  if(!b){b=document.createElement('span');b.id='syncBadge';b.className='sync-badge';tb.appendChild(b)}
  b.className='sync-badge'+(st==='syncing'?' syncing':st==='error'?' error':'');
  b.textContent=st==='syncing'?'در حال همگام‌سازی...':st==='error'?'خطا در اتصال — تلاش مجدد':'متصل به پایگاه داده ابری';
}
function mergeFromServer(serverState,ver,meObj){
  const localDelta=lastSyncedDb?computeDelta(lastSyncedDb,db):[];
  db=applyDelta(serverState,localDelta);
  lastSyncedDb=structuredClone(serverState);serverVersion=ver;
  if(meObj)me=meObj;
  if(!refreshMe()){forceLogout('دسترسی این حساب توسط مدیر تغییر کرده است.');return}
  cacheLocal();updateSyncBadge('online');
  if(!shouldDeferRender())render();
}
let retryTimer=null,lastRejectAlert=0;
function notifyRejected(list){
  console.warn('Some operations were rejected by server:',list);
  const now=Date.now();if(now-lastRejectAlert<4000)return;lastRejectAlert=now;
  const reasons=new Set(list.map(r=>r.reason||''));
  let msg='برخی تغییرات در سرور ذخیره نشدند:\n';
  if(reasons.has('FORBIDDEN'))msg+='• عدم مجوز برای یک یا چند مورد (دسترسی نقش شما محدود است).\n';
  if([...reasons].some(r=>r&&r!=='FORBIDDEN'))msg+='• احتمال تکراری بودن نام کاربری/نام کلاس یا اطلاعات نامعتبر (مانند حذف آخرین مدیر).\n';
  msg+='فهرست اطلاعات به حالت سرور بازگردانده شد.';
  alert(msg);
}
async function syncNow(){
  if(!sessionToken||!lastSyncedDb||!me)return;
  if(syncInFlight){syncAgain=true;return}
  syncInFlight=true;updateSyncBadge('syncing');
  clearTimeout(retryTimer);syncAgain=false;
  let failed=false;
  try{
    await uploadPendingFiles(db);
    ensureIds(db);
    const ops=computeDelta(lastSyncedDb,db);
    stripPasswordsInPlace(db);
    const sentSnapshot=structuredClone(db);
    if(ops.length){
      const res=await rpc('app_sync',{p_token:sessionToken,p_ops:ops});
      const laterDelta=computeDelta(sentSnapshot,db);
      lastSyncedDb=structuredClone(res.state);serverVersion=res.version;
      db=applyDelta(res.state,laterDelta);
      stripPasswordsInPlace(db);
      if(res.rejected&&res.rejected.length)notifyRejected(res.rejected);
    }
    if(!refreshMe()){forceLogout('حساب شما توسط مدیر حذف شده است.');return}
    cacheLocal();updateSyncBadge('online');
    if(!shouldDeferRender()&&ops.length)render();
  }catch(err){
    failed=true;
    stripPasswordsInPlace(db);
    if(String(err.message).includes('SESSION_EXPIRED')){handleSessionExpired();return}
    console.warn('Sync error:',err.message);
    updateSyncBadge('error');
    clearTimeout(retryTimer);
    retryTimer=setTimeout(()=>{if(sessionToken&&me&&navigator.onLine!==false)syncNow()},8000);
  }finally{
    syncInFlight=false;
    if(!failed&&syncAgain&&sessionToken&&me)setTimeout(()=>syncNow(),80);
  }
}
function scheduleSync(){if(!me||!sessionToken)return;updateSyncBadge('syncing');clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncNow(),200)}
async function pollState(){
  if(!sessionToken||!me||document.hidden||syncInFlight)return;
  try{
    const res=await rpc('app_get_state',{p_token:sessionToken,p_known_version:serverVersion});
    if(res.me&&me){me={...res.me};role=me.role}
    if(res.changed&&res.state)mergeFromServer(res.state,res.version,res.me);
    else updateSyncBadge('online');
  }catch(err){
    if(String(err.message).includes('SESSION_EXPIRED')){handleSessionExpired();return}
    if(syncBadgeState!=='syncing')updateSyncBadge('error');
  }
}
function startPolling(){clearInterval(pollTimer);pollTimer=setInterval(pollState,5000)}
function friendlyLoginError(err){
  const m=String(err&&err.message||'');
  if(m.includes('CONFIG_MISSING'))return 'تنظیمات اتصال به پایگاه داده هنوز انجام نشده است.';
  if(m.includes('INVALID_CREDENTIALS'))return 'نام کاربری یا رمز عبور درست نیست.';
  if(err&&(err.name==='TypeError'||err.name==='AbortError'||/fetch|network|abort|timeout/i.test(m)))return 'عدم اتصال به سرور. لطفاً اینترنت خود را بررسی کنید.';
  return 'خطا در ورود: '+m;
}
function applySession(res){
  sessionToken=res.token;localStorage.setItem(TOKEN_KEY,sessionToken);
  me=res.me;role=res.me.role;db=res.state;lastSyncedDb=structuredClone(res.state);serverVersion=res.version;section='داشبورد';
  cacheLocal();
  $('loginView').classList.add('hidden');$('dashboardView').classList.remove('hidden');
  render();startPolling();updateSyncBadge('online');
}
async function login(){
  if(loginBusy)return;
  if(!configReady()){$('loginError').textContent='سامانه هنوز به پایگاه داده متصل نشده است.';return}
  const u=$('username').value.trim(),p=$('password').value,btn=document.querySelector('#loginForm button[type=submit]');
  $('loginError').textContent='';loginBusy=true;
  if(btn){btn.disabled=true;btn.dataset.orig=btn.textContent;btn.textContent='در حال ورود...'}
  try{
    const res=await rpc('app_login',{p_username:u,p_password:p});
    applySession(res);
  }catch(err){$('loginError').textContent=friendlyLoginError(err)}
  finally{loginBusy=false;if(btn){btn.disabled=false;btn.textContent=btn.dataset.orig||'ورود به سامانه'}}
}
$('loginForm').addEventListener('submit',e=>{e.preventDefault();login()});
function cleanupSession(){
  clearInterval(pollTimer);clearTimeout(syncTimer);clearTimeout(retryTimer);sessionToken='';localStorage.removeItem(TOKEN_KEY);
  me=null;role='';lastSyncedDb=null;serverVersion=0;
  $('dashboardView').classList.add('hidden');$('loginView').classList.remove('hidden');
  try{$('loginForm').reset()}catch(e){}
}
function logout(){const tok=sessionToken;cleanupSession();if(tok)rpc('app_logout',{p_token:tok}).catch(()=>{})}
function forceLogout(msg){cleanupSession();$('loginError').textContent=msg||'از حساب خارج شدید.'}
function handleSessionExpired(){forceLogout('نشست شما به پایان رسیده است. لطفاً دوباره وارد شوید.')}
const R=['مشاور','مسئول کلاس','مسئول لیگستان','مسئول نماز و نهار','مسئول مراسمات'];
function myRoles(){let s=db.students.find(x=>x.id===me?.id);return s?.responsibilities||[]}
function isCounselor(){return role==='دانش‌آموز'&&myRoles().includes('مشاور')}
function isManager(){return role==='مدیر'||myRoles().includes('مشاور')}
function menu(){let m=['داشبورد','تغییر رمز عبور'];if(isManager())m.push('دانش‌آموزان','معلمان','مدیران','کلاس‌ها','والدین',...(isCounselor()?[]:['نمرات']),'مسئولیت‌ها','تکالیف','پیام‌رسان','انضباط','لیگستان','نماز و نهار','مراسمات','اطلاعیه‌ها');else if(role==='معلم')m.push('کلاس‌های من','تکالیف','ثبت نمره','پیام‌رسان','حضور و غیاب','اطلاعیه‌ها');else if(role==='دانش‌آموز'){m.push('نمرات من','تکالیف','پیام‌رسان','ساعت مطالعه','برنامه هفتگی','مسئولیت‌های من','لیگستان','نماز و نهار','مراسمات','اطلاعیه‌ها');if(myRoles().includes('مسئول کلاس'))m.push('ابزار مسئول کلاس');if(myRoles().includes('مسئول لیگستان'))m.push('مدیریت لیگستان');if(myRoles().includes('مسئول نماز و نهار'))m.push('مدیریت نماز و نهار');if(myRoles().includes('مسئول مراسمات'))m.push('مدیریت مراسمات')}else m.push('نمرات فرزندم','تکالیف فرزندم','پیام‌رسان','حضور و غیاب','اطلاعیه‌ها','لیگستان','نماز و نهار','مراسمات');return [...new Set(m)]}
function unreadCount(fromId){return db.messages.filter(m=>m.to===me?.id&&m.from===fromId&&!m.read).length}
function totalUnread(){return db.messages.filter(m=>m.to===me?.id&&!m.read).length}
function render(){let ms=menu();if(!ms.includes(section))section='داشبورد';$('dashboardView').innerHTML=`<div class="layout"><aside class="sidebar"><div class="side-brand"><div class="brand-mark">د</div><div><strong>درس‌یار</strong><small>سامانه آموزشی مدرسه</small></div></div><div><div class="nav-label">منوی اصلی</div><nav class="nav-list">${ms.map(x=>`<button class="nav-btn ${x===section?'active':''}" data-sec="${esc(x)}">${esc(x)}${x==='پیام‌رسان'&&totalUnread()?` <span class="nav-unread">${totalUnread()}</span>`:''}</button>`).join('')}</nav></div><div class="sidebar-bottom"><button class="logout" id="out">خروج از حساب</button></div></aside><main class="main"><header class="topbar"><div><h2>${esc(section)}</h2><p>به فضای آموزشی درس‌یار خوش آمدید.</p></div><div class="user-pill">● ${esc(me.name||me.first+' '+me.last)} · ${role}</div></header><div id="content"></div><p class="footer-note">درس‌یار</p></main></div>`;document.querySelectorAll('[data-sec]').forEach(b=>b.onclick=()=>{section=b.dataset.sec;render()});$('out').onclick=logout;page();updateSyncBadge(syncBadgeState)}
function panel(t,b){return `<section class="panel"><div class="panel-head"><h3>${t}</h3></div>${b}</section>`}function field(label,name,type='text',extra=''){return `<div class="field"><label>${label}</label><input name="${name}" type="${type}" ${extra} required></div>`}function form(idv,fields,btn='ثبت'){return `<form id="${idv}"><div class="field-grid">${fields}</div><div class="form-actions"><button class="primary">${btn}</button></div></form>`}function table(head,rows){return `<div class="table-wrap"><table><thead><tr>${head.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows||`<tr><td colspan="${head.length}" class="empty">موردی ثبت نشده است.</td></tr>`}</tbody></table></div>`}function stats(){return `<div class="stats"><div class="stat"><span>دانش‌آموزان</span><strong>${db.students.length}</strong></div><div class="stat"><span>معلمان</span><strong>${db.teachers.length}</strong></div><div class="stat"><span>تکالیف</span><strong>${db.tasks.length}</strong></div><div class="stat"><span>پیام‌ها</span><strong>${db.messages.length}</strong></div></div>`}
function page(){let c=$('content');if(section==='داشبورد'){c.innerHTML=stats()+panel('خوش آمدید',`<p>از منوی کناری برای استفاده از امکانات درس‌یار استفاده کنید.</p><p class="muted">سمت‌های فعال شما: ${myRoles().join('، ')||'بدون مسئولیت ویژه'}</p>`);return}if(section==='تغییر رمز عبور')return passwordPage(c);if(section==='نمرات'&&isCounselor()){c.innerHTML=panel('دسترسی محدود','<p>مشاور به نمرات هیچ‌یک از دانش‌آموزان دسترسی ندارد.</p>');return}if(['دانش‌آموزان','معلمان','مدیران','کلاس‌ها','والدین','نمرات','مسئولیت‌ها'].includes(section)&&isManager())return adminPage(c);if(section==='تکالیف'||section==='تکالیف فرزندم')return tasksPage(c);if(section==='پیام‌رسان')return chatPage(c);if(section==='ثبت نمره')return gradePage(c);if(section==='نمرات من'||section==='نمرات فرزندم')return gradeList(c);if(section==='کلاس‌های من')return classPage(c);if(section==='حضور و غیاب')return attendancePage(c);if(section==='مسئولیت‌های من'||section==='ابزار مسئول کلاس'||section==='مدیریت لیگستان'||section==='مدیریت نماز و نهار'||section==='مدیریت مراسمات')return responsibilityPage(c);if(section==='لیگستان')return leaguePage(c,false);if(section==='نماز و نهار')return prayerPage(c,false);if(section==='مراسمات')return eventsPage(c,false);if(section==='انضباط')return disciplinePage(c);if(section==='ساعت مطالعه')return studyPage(c);if(section==='برنامه هفتگی')return c.innerHTML=panel('برنامه هفتگی','<p>برنامه هفتگی از بخش اطلاعیه‌ها و کلاس‌ها قابل پیگیری است.</p>');if(section==='اطلاعیه‌ها')return announcePage(c);c.innerHTML='<div class="empty">این بخش در دسترس نیست.</div>'}
function passwordPage(c){c.innerHTML=panel('تغییر رمز عبور',form('pw',field('رمز فعلی','old','password')+field('رمز جدید','next','password','minlength="6"')+field('تکرار رمز جدید','again','password','minlength="6"'),'ذخیره رمز جدید'));$('pw').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target),next=String(f.get('next'));if(next!==f.get('again'))return alert('تکرار رمز با رمز جدید یکسان نیست.');let btn=e.target.querySelector('button');try{btn&&(btn.disabled=true);await rpc('app_change_password',{p_token:sessionToken,p_old:String(f.get('old')||''),p_new:next});alert('رمز عبور تغییر کرد.');e.target.reset()}catch(err){let m=String(err.message);if(m.includes('WRONG_PASSWORD'))alert('رمز فعلی درست نیست.');else if(m.includes('WEAK_PASSWORD'))alert('رمز جدید باید حداقل ۶ کاراکتر باشد.');else if(m.includes('SESSION_EXPIRED'))handleSessionExpired();else alert('خطا در تغییر رمز: '+m)}finally{btn&&(btn.disabled=false)}}}
function adminPage(c){let html='';
if(section==='دانش‌آموزان'){
html=panel('افزودن دانش‌آموز',form('addS',field('نام','first')+field('نام خانوادگی','last')+field('پایه','grade')+`<div class="field"><label>کلاس</label><select name="className">${db.classes.map(x=>`<option>${esc(x.name)}</option>`).join('')}</select></div>`+field('نام کاربری','username')+field('رمز اولیه','password','password')))+panel('فهرست دانش‌آموزان',table(['نام','پایه','کلاس','نام کاربری','عملیات'],db.students.map(s=>`<tr><td>${esc(s.first+' '+s.last)}</td><td>${esc(s.grade)}</td><td>${esc(s.className)}</td><td>${esc(s.username)}</td><td><button class="action" data-edit-student="${s.id}">ویرایش</button> <button class="action del" data-remove="students:${s.id}">حذف</button></td></tr>`).join('')))}
if(section==='معلمان'){
html=panel('افزودن معلم',form('addT',field('نام و نام خانوادگی','name')+field('درس','subject')+field('نام کاربری','username')+field('رمز اولیه','password','password')))+panel('فهرست معلمان',table(['نام','درس','نام کاربری','کلاس‌های مسئول','عملیات'],db.teachers.map(t=>`<tr><td>${esc(t.name)}</td><td>${esc(t.subject)}</td><td>${esc(t.username)}</td><td>${db.classes.filter(k=>k.teacher===t.name).map(k=>esc(k.name)).join('، ')||'—'}</td><td><button class="action" data-edit-teacher="${t.id}">ویرایش</button> <button class="action del" data-remove="teachers:${t.id}">حذف</button></td></tr>`).join('')))}
if(section==='مدیران'){
html=panel('افزودن مدیر جدید',form('addA',field('نام و نام خانوادگی','name')+field('نام کاربری','username')+field('رمز اولیه','password','password')))+panel('مدیران سامانه',table(['نام','نام کاربری','عملیات'],db.admins.map(a=>`<tr><td>${esc(a.name)}</td><td>${esc(a.username)}</td><td><button class="action" data-edit-admin="${a.id}">ویرایش</button> ${a.id===me.id?'مدیر فعلی':`<button class="action del" data-remove="admins:${a.id}">حذف</button>`}</td></tr>`).join('')))}
if(section==='کلاس‌ها'){
html=panel('افزودن کلاس',form('addC',field('نام کلاس','name')+`<div class="field"><label>معلم مسئول</label><select name="teacher"><option value="">بدون معلم</option>${db.teachers.map(t=>`<option>${esc(t.name)}</option>`).join('')}</select></div>`))+panel('کلاس‌ها',table(['نام','معلم','تعداد دانش‌آموز','عملیات'],db.classes.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.teacher||'—')}</td><td>${db.students.filter(s=>s.className===x.name).length}</td><td><button class="action" data-edit-class="${x.id}">ویرایش</button> <button class="action del" data-remove="classes:${x.id}">حذف</button></td></tr>`).join('')))}
if(section==='والدین'){
html=panel('افزودن والد',form('addP',field('نام والد','name')+field('نام کاربری','username')+field('رمز اولیه','password','password')+`<div class="field"><label>فرزند</label><select name="sid">${db.students.map(s=>`<option value="${s.id}">${esc(s.first+' '+s.last)}</option>`).join('')}</select></div>`))+panel('والدین',table(['نام','نام کاربری','فرزندان','عملیات'],db.parents.map(p=>`<tr><td>${esc(p.name)}</td><td>${esc(p.username)}</td><td>${(p.studentIds||[]).map(sid=>{let s=db.students.find(x=>x.id===sid);return s?esc(s.first+' '+s.last):''}).join('، ')}</td><td><button class="action" data-edit-parent="${p.id}">ویرایش</button> <button class="action del" data-remove="parents:${p.id}">حذف</button></td></tr>`).join('')))}
if(section==='نمرات')html=panel('همه نمرات',table(['دانش‌آموز','عنوان','نمره'],db.grades.map(g=>`<tr><td>${studentName(g.studentId)}</td><td>${esc(g.title)}</td><td>${g.score} از ${g.total}</td></tr>`).join('')));
if(section==='مسئولیت‌ها')html=panel('اختصاص مسئولیت به دانش‌آموز',`<form id="resp"><div class="field-grid"><div class="field"><label>دانش‌آموز</label><select name="sid">${db.students.map(s=>`<option value="${s.id}">${esc(s.first+' '+s.last)}</option>`).join('')}</select></div><div class="field"><label>مسئولیت</label><select name="r">${R.map(x=>`<option>${x}</option>`).join('')}</select></div></div><div class="form-actions"><button class="primary">اختصاص مسئولیت</button></div></form>`)+panel('مسئولیت‌های فعال',table(['دانش‌آموز','سمت','عملیات'],db.students.flatMap(s=>(s.responsibilities||[]).map(r=>`<tr><td>${esc(s.first+' '+s.last)}</td><td>${r}</td><td><button class="action" data-edit-role="${s.id}|${r}">ویرایش سمت</button> <button class="action del" data-revoke="${s.id}|${r}">لغو</button></td></tr>`)).join('')));
c.innerHTML=html;bindAdminForms();
document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{let [arr,bid]=b.dataset.remove.split(':');if(arr==='admins'&&bid===me.id)return alert('نمی‌توانید حسابی را که اکنون با آن وارد شده‌اید حذف کنید.');if(arr==='admins'&&db.admins.length<=1)return alert('حداقل یک مدیر باید باقی بماند.');if(!confirm('از حذف این مورد مطمئن هستید؟'))return;let item=db[arr].find(x=>x.id===bid);db[arr]=db[arr].filter(x=>x.id!==bid);if(arr==='teachers'&&item)db.classes.forEach(k=>{if(k.teacher===item.name)k.teacher=''});if(arr==='classes'&&item)db.students.forEach(st=>{if(st.className===item.name)st.className='بدون کلاس'});if(arr==='students'&&item)db.parents.forEach(pa=>pa.studentIds=(pa.studentIds||[]).filter(x=>x!==bid));save();page()});
document.querySelectorAll('[data-edit-student]').forEach(b=>b.onclick=()=>{let x=db.students.find(z=>z.id===b.dataset.editStudent);let first=prompt('نام',x.first);if(first===null)return;let last=prompt('نام خانوادگی',x.last);if(last===null)return;let grade=prompt('پایه',x.grade);if(grade===null)return;let cls=prompt('نام کلاس (یکی از کلاس‌های موجود): '+db.classes.map(k=>k.name).join('، '),x.className);if(cls===null)return;if(cls&&!db.classes.some(k=>k.name===cls))return alert('این کلاس وجود ندارد.');let username=prompt('نام کاربری',x.username);if(username===null)return;if(users().some(u=>u.id!==x.id&&u.username===username.trim()))return alert('این نام کاربری قبلاً استفاده شده است.');x.first=first.trim();x.last=last.trim();x.grade=grade.trim();x.className=cls.trim();x.username=username.trim();save();page()});
document.querySelectorAll('[data-edit-admin]').forEach(b=>b.onclick=()=>{let x=db.admins.find(z=>z.id===b.dataset.editAdmin);let name=prompt('نام مدیر',x.name);if(name===null)return;let username=prompt('نام کاربری',x.username);if(username===null)return;if(users().some(u=>u.id!==x.id&&u.username===username.trim()))return alert('این نام کاربری قبلاً استفاده شده است.');x.name=name.trim();x.username=username.trim();save();page()});
document.querySelectorAll('[data-edit-teacher]').forEach(b=>b.onclick=()=>{let x=db.teachers.find(z=>z.id===b.dataset.editTeacher);let name=prompt('نام و نام خانوادگی معلم',x.name);if(name===null)return;let subject=prompt('درس',x.subject);if(subject===null)return;let username=prompt('نام کاربری',x.username);if(username===null)return;if(users().some(u=>u.id!==x.id&&u.username===username))return alert('این نام کاربری قبلاً استفاده شده است.');db.classes.forEach(k=>{if(k.teacher===x.name)k.teacher=name.trim()});x.name=name.trim();x.subject=subject.trim();x.username=username.trim();save();page()});
document.querySelectorAll('[data-edit-class]').forEach(b=>b.onclick=()=>{let x=db.classes.find(z=>z.id===b.dataset.editClass);let name=prompt('نام کلاس',x.name);if(name===null)return;if(db.classes.some(k=>k.id!==x.id&&k.name===name.trim()))return alert('نام این کلاس تکراری است.');let teacher=prompt('نام معلم مسئول (خالی = بدون معلم): '+db.teachers.map(t=>t.name).join('، '),x.teacher||'');if(teacher===null)return;if(teacher&&!db.teachers.some(t=>t.name===teacher.trim()))return alert('معلم انتخاب‌شده وجود ندارد.');db.students.forEach(st=>{if(st.className===x.name)st.className=name.trim()});x.name=name.trim();x.teacher=teacher.trim();save();page()});
document.querySelectorAll('[data-edit-parent]').forEach(b=>b.onclick=()=>{let x=db.parents.find(z=>z.id===b.dataset.editParent);let name=prompt('نام والد',x.name);if(name===null)return;let username=prompt('نام کاربری',x.username);if(username===null)return;if(users().some(u=>u.id!==x.id&&u.username===username))return alert('این نام کاربری قبلاً استفاده شده است.');let child=prompt('شناسه فرزند برای اتصال (از فهرست دانش‌آموزان انتخاب کنید): '+db.students.map(st=>st.id+' = '+st.first+' '+st.last).join(' | '),(x.studentIds||[])[0]||'');if(child===null)return;if(child&&!db.students.some(st=>st.id===child))return alert('شناسه دانش‌آموز معتبر نیست.');x.name=name.trim();x.username=username.trim();x.studentIds=child?[child]:[];save();page()});
document.querySelectorAll('[data-edit-role]').forEach(b=>b.onclick=()=>{let [sid,oldRole]=b.dataset.editRole.split('|'),st=db.students.find(z=>z.id===sid),next=prompt('سمت جدید: '+R.join('، '),oldRole);if(next===null)return;if(!R.includes(next.trim()))return alert('سمت نامعتبر است.');st.responsibilities=st.responsibilities.filter(z=>z!==oldRole);if(!st.responsibilities.includes(next.trim()))st.responsibilities.push(next.trim());save();page()});
document.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=()=>{let [sid,r]=b.dataset.revoke.split('|'),st=db.students.find(x=>x.id===sid);if(st)st.responsibilities=(st.responsibilities||[]).filter(x=>x!==r);save();page()});
if($('resp'))$('resp').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),st=db.students.find(x=>x.id===f.get('sid')),r=f.get('r');if(!st)return;st.responsibilities=st.responsibilities||[];if(!st.responsibilities.includes(r))st.responsibilities.push(r);save();page()}}
function bindAdminForms(){let specs={addS:['students',f=>({id:id(),first:f.get('first'),last:f.get('last'),grade:f.get('grade'),className:f.get('className'),username:f.get('username'),password:f.get('password'),responsibilities:[]})],addT:['teachers',f=>({id:id(),name:f.get('name'),subject:f.get('subject'),username:f.get('username'),password:f.get('password')})],addA:['admins',f=>({id:id(),name:f.get('name'),username:f.get('username'),password:f.get('password')})],addC:['classes',f=>({id:id(),name:f.get('name'),teacher:f.get('teacher')})],addP:['parents',f=>({id:id(),name:f.get('name'),username:f.get('username'),password:f.get('password'),studentIds:[f.get('sid')]})]};Object.entries(specs).forEach(([fid,[arr,make]])=>{if($(fid))$(fid).onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),obj=make(f);if(obj.username!==undefined){obj.username=String(obj.username||'').trim();if(!obj.username)return alert('نام کاربری نمی‌تواند خالی باشد.');if(users().some(x=>x.username===obj.username))return alert('نام کاربری تکراری است.');if(String(obj.password||'').length<4)return alert('رمز اولیه باید حداقل ۴ کاراکتر باشد.')}if(arr==='classes'){obj.name=String(obj.name||'').trim();if(!obj.name)return alert('نام کلاس نمی‌تواند خالی باشد.');if(db.classes.some(x=>x.name===obj.name))return alert('نام کلاس تکراری است.')}db[arr].push(obj);save();page()}})}
function studentName(sid){let s=db.students.find(x=>x.id===sid);return s?esc(s.first+' '+s.last):'—'}function myStudents(){if(role==='معلم'){let cls=db.classes.filter(x=>x.teacher===me.name).map(x=>x.name);return db.students.filter(s=>cls.includes(s.className))}if(role==='والدین')return db.students.filter(s=>(me.studentIds||[]).includes(s.id));return db.students}
function gradePage(c){let ss=myStudents();c.innerHTML=panel('ثبت نمره',`<form id="gf"><div class="field-grid"><div class="field"><label>دانش‌آموز</label><select name="sid">${ss.map(s=>`<option value="${s.id}">${esc(s.first+' '+s.last)}</option>`).join('')}</select></div>${field('عنوان','title')}${field('نمره کسب‌شده','score','number','min="0" step="0.25"')}${field('نمره کل','total','number','min="0.25" step="0.25"')}</div><div class="form-actions"><button class="primary">ثبت نمره</button></div></form>`);$('gf').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),score=+f.get('score'),total=+f.get('total');if(score>total)return alert('نمره از نمره کل بیشتر است.');db.grades.push({id:id(),studentId:f.get('sid'),title:f.get('title'),score,total,teacher:me.name});save();page()}}
function gradeList(c){let ids=role==='والدین'?(me.studentIds||[]):[me.id];c.innerHTML=panel('کارنامه',table(['دانش‌آموز','عنوان','نمره'],db.grades.filter(g=>ids.includes(g.studentId)).map(g=>`<tr><td>${studentName(g.studentId)}</td><td>${esc(g.title)}</td><td>${g.score} از ${g.total}</td></tr>`).join('')))}
function classPage(c){let cs=db.classes.filter(x=>x.teacher===me.name);c.innerHTML=panel('کلاس‌های من',cs.map(x=>`<h4>${esc(x.name)}</h4>${table(['دانش‌آموز','پایه'],db.students.filter(s=>s.className===x.name).map(s=>`<tr><td>${esc(s.first+' '+s.last)}</td><td>${esc(s.grade)}</td></tr>`).join(''))}`).join(''))}
function fileControl(name='file'){return `<div class="field"><label>پیوست عکس یا PDF (حداکثر ۳ مگابایت)</label><input name="${name}" type="file" accept="image/*,application/pdf"></div>`}
function readFile(file){return new Promise((ok,no)=>{if(!file||!file.name)return ok(null);if(file.size>3*1024*1024)return no(Error('حجم فایل باید کمتر از ۳ مگابایت باشد.'));if(!(file.type.startsWith('image/')||file.type==='application/pdf'))return no(Error('فقط عکس یا PDF مجاز است.'));let r=new FileReader();r.onload=()=>ok({name:file.name,type:file.type,data:r.result,size:file.size});r.onerror=no;r.readAsDataURL(file)})}
function tasksPage(c){let teacher=role==='معلم',manager=isManager(),student=role==='دانش‌آموز',parent=role==='والدین';let allowed=teacher?myStudents().map(s=>s.id):student?[me.id]:parent?(me.studentIds||[]):db.students.map(s=>s.id);let visible=db.tasks.filter(t=>manager||t.studentIds.some(x=>allowed.includes(x))||!t.studentIds.length);let make=teacher||manager?panel('ایجاد تکلیف جدید',`<form id="taskForm"><div class="field-grid">${field('عنوان تکلیف','title')}<div class="field"><label>کلاس/دانش‌آموزان</label><select name="className"><option value="*">همه دانش‌آموزان</option>${(teacher?db.classes.filter(x=>x.teacher===me.name):db.classes).map(x=>`<option>${esc(x.name)}</option>`).join('')}</select></div>${field('مهلت تحویل','due','date')}${fileControl()}</div><div class="form-actions"><button class="primary">انتشار تکلیف</button></div></form>`):'';let rows=visible.map(t=>{let subs=(t.submissions||[]).filter(s=>!student&&!parent||allowed.includes(s.studentId));let canDeleteTask=manager||(teacher&&t.by===me.name);return `<article class="task-card"><h4>${esc(t.title)}</h4><p>مهلت: ${esc(t.due||'تعیین نشده')} · ثبت‌کننده: ${esc(t.by)}</p>${t.file?fileLink(t.file,'پیوست تکلیف: '):''}${student?`<form class="submitTask" data-task="${t.id}">${fileControl('submission')}<button class="primary">ارسال پاسخ</button></form>`:''}${subs.map(s=>`<p>ارسال از ${studentName(s.studentId)}: ${fileLink(s.file)} ·${esc(s.feedback||'در انتظار بررسی')}</p>`).join('')}${teacher||manager?`<button class="action" data-review="${t.id}">بررسی ارسال‌ها</button>`:''}${canDeleteTask?` <button type="button" class="action del" data-delete-task="${t.id}">حذف تکلیف</button>`:''}</article>`}).join('')||'<div class="empty">تکلیفی برای نمایش وجود ندارد.</div>';c.innerHTML=make+panel('تکالیف',rows);if($('taskForm'))$('taskForm').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target);try{let file=await readFile(f.get('file'));let cls=f.get('className');db.tasks.push({id:id(),title:f.get('title'),due:f.get('due'),by:me.name,file,studentIds:cls==='*'?[]:db.students.filter(s=>s.className===cls).map(s=>s.id),submissions:[]});save();page()}catch(err){alert(err.message)}};document.querySelectorAll('.submitTask').forEach(frm=>frm.onsubmit=async e=>{e.preventDefault();try{let f=new FormData(frm),file=await readFile(f.get('submission'));if(!file)return alert('ابتدا فایل را انتخاب کنید.');let t=db.tasks.find(x=>x.id===frm.dataset.task);t.submissions=t.submissions||[];t.submissions=t.submissions.filter(s=>s.studentId!==me.id);t.submissions.push({studentId:me.id,file,at:new Date().toLocaleString('fa-IR')});save();page()}catch(err){alert(err.message)}});document.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>{let t=db.tasks.find(x=>x.id===b.dataset.review);let list=t.submissions||[];if(!list.length)return alert('هنوز پاسخی ارسال نشده است.');let choices=list.map((s,i)=>(i+1)+') '+studentName(s.studentId)+' — '+s.file.name).join('\n');let n=Number(prompt('شماره پاسخ برای ثبت بازخورد:\n'+choices,'1'))-1;if(!Number.isInteger(n)||n<0||n>=list.length)return;let s=list[n],fb=prompt('بازخورد برای '+studentName(s.studentId));if(fb!==null){s.feedback=fb;save();page()}});document.querySelectorAll('[data-delete-task]').forEach(b=>b.onclick=()=>{let t=db.tasks.find(x=>x.id===b.dataset.deleteTask);if(!t||!(manager||(teacher&&t.by===me.name)))return alert('اجازه حذف این تکلیف را ندارید.');if(!confirm('این تکلیف و پاسخ‌های ثبت‌شده برای آن حذف شوند؟'))return;db.tasks=db.tasks.filter(x=>x.id!==t.id);save();page()})}
function chatPage(c){let all=users().filter(x=>x.id!==me.id);if(role==='دانش‌آموز')all=all.filter(x=>x.role==='دانش‌آموز'||x.role==='معلم');if(role==='والدین')all=all.filter(x=>x.role==='معلم'||x.role==='مدیر');all.sort((a,b)=>unreadCount(b.id)-unreadCount(a.id));let selected=all.find(x=>x.id===activeChat)||all[0];activeChat=selected?.id||'';if(activeChat){db.messages.forEach(m=>{if(m.to===me.id&&m.from===activeChat)m.read=true});save()}let msgs=db.messages.filter(m=>(m.from===me.id&&m.to===activeChat)||(m.to===me.id&&m.from===activeChat));let contacts=all.map(x=>{let n=unreadCount(x.id),last=db.messages.filter(m=>(m.from===me.id&&m.to===x.id)||(m.to===me.id&&m.from===x.id)).slice(-1)[0];return `<button type="button" class="chat-contact ${x.id===activeChat?'selected':''}" data-chat-user="${x.id}"><span class="chat-contact-name">${n?'<i class="unread-dot"></i>':''}${esc(x.name||x.first+' '+x.last)}</span><small>${esc(x.role)}${last?' · '+esc(last.text||'پیوست') : ''}</small>${n?`<b class="unread-count">${n}</b>`:''}</button>`}).join('');c.innerHTML=panel('پیام‌های دریافتی',`<div class="chat-contacts">${contacts||'<p class="empty">مخاطبی برای نمایش وجود ندارد.</p>'}</div>`)+panel('گفت‌وگو با '+esc(selected?.name||selected?.first+' '+selected?.last||'مخاطب را انتخاب کنید'),`${selected?`<div class="chat-window">${msgs.map(m=>{let sender=users().find(u=>u.id===m.from);return `<div class="message ${m.from===me.id?'mine':''}"><strong class="message-sender">${m.from===me.id?'شما':esc(sender?.name||sender?.first+' '+sender?.last||'کاربر')}</strong><p>${esc(m.text||'')}</p>${m.file?fileLink(m.file):''}<small>${esc(m.at)}</small></div>`}).join('')||'<p class="empty">هنوز پیامی در این گفت‌وگو نیست.</p>'}</div><form id="sendMsg"><div class="field"><label>پیام متنی (بدون نیاز به فایل)</label><textarea name="text" rows="3" placeholder="مثلاً: سلام"></textarea></div><div class="field"><label>پیوست اختیاری عکس یا PDF</label><input name="file" type="file" accept="image/*,application/pdf"></div><button class="primary">ارسال پیام</button></form>`:'<p class="empty">برای شروع، یک مخاطب انتخاب کنید.</p>'}`);document.querySelectorAll('[data-chat-user]').forEach(b=>b.onclick=()=>{activeChat=b.dataset.chatUser;page()});if($('sendMsg'))$('sendMsg').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target),textv=String(f.get('text')||'').trim();try{let file=await readFile(f.get('file'));if(!textv&&!file)return alert('متن پیام را بنویسید یا یک فایل پیوست کنید.');if(!activeChat)return alert('ابتدا مخاطب را انتخاب کنید.');db.messages.push({id:id(),from:me.id,to:activeChat,text:textv,file,read:false,at:new Date().toLocaleString('fa-IR')});save();page()}catch(err){alert(err.message)}}}
function attendancePage(c){let ss=myStudents();c.innerHTML=panel('ثبت حضور و غیاب',`<form id="att"><div class="field-grid"><div class="field"><label>دانش‌آموز</label><select name="sid">${ss.map(s=>`<option value="${s.id}">${esc(s.first+' '+s.last)}</option>`).join('')}</select></div><div class="field"><label>وضعیت</label><select name="status"><option>حاضر</option><option>غایب</option><option>با تأخیر</option><option>موجه</option></select></div>${field('تاریخ','date','date')}</div><button class="primary">ثبت</button></form>`)+panel('سوابق',table(['دانش‌آموز','وضعیت','تاریخ'],db.attendance.filter(a=>ss.some(s=>s.id===a.sid)).map(a=>`<tr><td>${studentName(a.sid)}</td><td>${a.status}</td><td>${esc(a.date)}</td></tr>`).join('')));$('att').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.attendance.push({sid:f.get('sid'),status:f.get('status'),date:f.get('date')});save();page()}}
function responsibilityPage(c){let r=myRoles();if(section==='مسئولیت‌های من'){c.innerHTML=panel('سمت‌های من',r.map(x=>`<p class="tag">${x}</p>`).join('')||'<p>هنوز مسئولیتی به شما واگذار نشده است.</p>')+panel('امکانات سمت‌ها','<p>ابزارهای اجرایی سمت‌های شما در همین منو قرار می‌گیرند.</p>');return}if(section==='ابزار مسئول کلاس'&&r.includes('مسئول کلاس'))return disciplinePage(c,true);if(section==='مدیریت لیگستان'&&r.includes('مسئول لیگستان'))return leaguePage(c,true);if(section==='مدیریت نماز و نهار'&&r.includes('مسئول نماز و نهار'))return prayerPage(c,true);if(section==='مدیریت مراسمات'&&r.includes('مسئول مراسمات'))return eventsPage(c,true);c.innerHTML='<div class="empty">این ابزار برای حساب شما فعال نیست.</div>'}
function disciplinePage(c,studentLead=false){let ss=studentLead?myStudents():db.students;let canDelete=d=>isManager()||(role==='دانش‌آموز'&&myRoles().includes('مسئول کلاس')&&d.type==='نمره منفی انضباطی'&&d.byUserId===me.id);let history=db.discipline.map(d=>`<tr><td>${studentName(d.sid)}</td><td>${esc(d.type)}</td><td>${esc(d.reason)}</td><td>${esc(d.by)}</td><td>${esc(d.until||'—')}</td><td>${canDelete(d)?`<button class="action del" data-del-disc="${d.id}">حذف</button>`:'—'}</td></tr>`).join('');c.innerHTML=panel('ثبت مورد انضباطی',`<form id="disc"><div class="field-grid"><div class="field"><label>دانش‌آموز</label><select name="sid">${ss.map(s=>`<option value="${s.id}">${esc(s.first+' '+s.last)}</option>`).join('')}</select></div>${field('شرح موضوع','reason')}<div class="field"><label>نوع</label><select name="type"><option>نمره منفی انضباطی</option><option>اخراج از کلاس</option><option>محرومیت</option></select></div>${field('پایان محرومیت (در صورت نیاز)','until','date')}</div><button class="primary">ثبت و ارسال گزارش</button></form>`)+panel('سوابق انضباطی',table(['دانش‌آموز','نوع','شرح','ثبت‌کننده','پایان','عملیات'],history));$('disc').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.discipline.push({id:id(),sid:f.get('sid'),reason:f.get('reason'),type:f.get('type'),until:f.get('until'),by:me.name,byUserId:me.id,reported:true});save();alert('مورد ثبت شد و در گزارش مدیر قرار گرفت.');page()};document.querySelectorAll('[data-del-disc]').forEach(b=>b.onclick=()=>{let d=db.discipline.find(x=>x.id===b.dataset.delDisc);if(!d||!canDelete(d))return alert('اجازه حذف این مورد را ندارید.');if(!confirm('این مورد انضباطی حذف شود؟'))return;db.discipline=db.discipline.filter(x=>x.id!==d.id);save();page()})}
function leaguePage(c,manage){let can=manage||isManager();let make=can?panel('ساخت جدول لیگ جدید',form('leagueForm',field('نام لیگ','name')+field('توضیحات','desc'))):'';let tables=db.leagueTables.map(t=>`<div class="panel"><div class="panel-head"><h3>${esc(t.name)}</h3>${can?`<button type="button" class="action del" data-delete-league="${t.id}">حذف جدول لیگ</button>`:''}</div><p>${esc(t.desc||'')}</p>${can?`<form class="matchForm" data-league="${t.id}"><div class="field-grid">${field('تیم میزبان','home')}${field('تیم مهمان','away')}${field('گل میزبان','hg','number','min="0"')}${field('گل مهمان','ag','number','min="0"')}${field('گلزنان (نام و تعداد)','scorers')}${field('پاس گل (نام بازیکن)','assists')}</div><button class="primary">ثبت بازی</button></form>`:''}${leagueStandings(t.id)}</div>`).join('');c.innerHTML=make+(tables||'<div class="empty">هنوز جدولی ساخته نشده است.</div>');if($('leagueForm'))$('leagueForm').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.leagueTables.push({id:id(),name:f.get('name'),desc:f.get('desc')});save();page()};document.querySelectorAll('.matchForm').forEach(frm=>frm.onsubmit=e=>{e.preventDefault();let f=new FormData(frm);db.leagueMatches.push({id:id(),league:frm.dataset.league,home:f.get('home'),away:f.get('away'),hg:+f.get('hg'),ag:+f.get('ag'),scorers:f.get('scorers'),assists:f.get('assists')});save();page()});document.querySelectorAll('[data-delete-league]').forEach(b=>b.onclick=()=>{if(!can)return alert('اجازه حذف ندارید.');let lid=b.dataset.deleteLeague;if(!confirm('این جدول لیگ و تمام بازی‌های ثبت‌شده در آن حذف شوند؟'))return;db.leagueTables=db.leagueTables.filter(t=>t.id!==lid);db.leagueMatches=db.leagueMatches.filter(m=>m.league!==lid);save();page()})}
function leagueStandings(lid){let ms=db.leagueMatches.filter(m=>m.league===lid),teams={};ms.forEach(m=>{for(let n of [m.home,m.away])teams[n]??={name:n,p:0,w:0,d:0,l:0,gf:0,ga:0,pts:0};let h=teams[m.home],a=teams[m.away];h.p++;a.p++;h.gf+=m.hg;h.ga+=m.ag;a.gf+=m.ag;a.ga+=m.hg;if(m.hg>m.ag){h.w++;h.pts+=3;a.l++}else if(m.hg<m.ag){a.w++;a.pts+=3;h.l++}else{h.d++;a.d++;h.pts++;a.pts++}});let rows=Object.values(teams).sort((a,b)=>b.pts-a.pts||(b.gf-b.ga)-(a.gf-a.ga)).map((t,i)=>`<tr><td>${i+1}</td><td>${esc(t.name)}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}:${t.ga}</td><td>${t.pts}</td></tr>`).join('');return table(['رتبه','تیم','بازی','برد','مساوی','باخت','گل زده:خورده','امتیاز'],rows)+`<h4>بازی‌ها</h4>`+table(['میزبان','نتیجه','مهمان','گلزنان','پاس گل'],ms.map(m=>`<tr><td>${esc(m.home)}</td><td>${m.hg} - ${m.ag}</td><td>${esc(m.away)}</td><td>${esc(m.scorers||'—')}</td><td>${esc(m.assists||'—')}</td></tr>`).join(''))}
function prayerPage(c,manage=false){let can=manage||isManager();let make=can?panel('برنامه‌ریزی نماز و نهار',`<form id="prayer"><div class="field-grid"><div class="field"><label>گروه</label><select name="group"><option>گروه ۱</option><option>گروه ۲</option><option>گروه ۳</option><option>گروه ۴</option></select></div><div class="field"><label>نوع برنامه</label><select name="kind"><option>پهن کردن سجاده</option><option>پهن کردن سفره</option><option>جمع‌آوری</option></select></div>${field('روز','day')}${field('زمان','time','time')}</div><button class="primary">ثبت برنامه</button></form>`):'';c.innerHTML=make+panel('برنامه چهار گروه',table(['گروه','وظیفه','روز','زمان','ثبت‌کننده','عملیات'],db.prayerPlan.map((p,i)=>`<tr><td>${esc(p.group)}</td><td>${esc(p.kind)}</td><td>${esc(p.day)}</td><td>${esc(p.time)}</td><td>${esc(p.by)}</td><td>${can?`<button type="button" class="action del" data-delete-prayer="${i}">حذف</button>`:'—'}</td></tr>`).join('')));if($('prayer'))$('prayer').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.prayerPlan.push({id:id(),group:f.get('group'),kind:f.get('kind'),day:f.get('day'),time:f.get('time'),by:me.name});save();page()};document.querySelectorAll('[data-delete-prayer]').forEach(b=>b.onclick=()=>{if(!can)return alert('اجازه حذف ندارید.');if(!confirm('این برنامه نماز و نهار حذف شود؟'))return;db.prayerPlan.splice(Number(b.dataset.deletePrayer),1);save();page()})}
function eventsPage(c,manage=false){let can=manage||isManager();let make=can?panel('ثبت مراسم یا یادآوری',form('eventForm',field('عنوان مراسم/یادآوری','title')+field('تاریخ','date','date')+field('توضیحات','desc'))):'';c.innerHTML=make+panel('مراسمات و یادآوری‌ها',table(['عنوان','تاریخ','توضیحات','ثبت‌کننده',...(can?['عملیات']:[])],db.events.map((x,i)=>`<tr><td>${esc(x.title)}</td><td>${esc(x.date)}</td><td>${esc(x.desc)}</td><td>${esc(x.by)}</td>${can?`<td><button type="button" class="action del" data-delete-event="${i}">حذف مراسم</button></td>`:''}</tr>`).join('')));if($('eventForm'))$('eventForm').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.events.push({id:id(),title:f.get('title'),date:f.get('date'),desc:f.get('desc'),by:me.name});save();page()};document.querySelectorAll('[data-delete-event]').forEach(b=>b.onclick=()=>{if(!can)return alert('اجازه حذف مراسم را ندارید.');let i=Number(b.dataset.deleteEvent);if(!db.events[i])return;if(!confirm('این اطلاعیه مراسمات حذف شود؟'))return;db.events.splice(i,1);save();page()})}
function studyPage(c){let mine=db.studyLogs.filter(x=>x.sid===me.id);c.innerHTML=panel('ثبت ساعت مطالعه',`<form id="study"><div class="field-grid">${field('موضوع یا درس','subject')}${field('مدت مطالعه (دقیقه)','minutes','number','min="1" max="1440"')}${field('تاریخ','date','date')}</div><button class="primary">ثبت مطالعه</button></form>`)+panel('سوابق مطالعه',table(['درس','مدت','تاریخ'],mine.map(x=>`<tr><td>${esc(x.subject)}</td><td>${x.minutes} دقیقه</td><td>${esc(x.date)}</td></tr>`).join('')));$('study').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.studyLogs.push({sid:me.id,subject:f.get('subject'),minutes:+f.get('minutes'),date:f.get('date')});save();page()}}
function announcePage(c){let can=role==='معلم'||isManager();c.innerHTML=(can?panel('ارسال اطلاعیه',form('ann',field('عنوان','title')+field('متن اطلاعیه','body'))):'')+panel('اطلاعیه‌ها',db.announcements.map((a,i)=>`<article class="task-card"><div class="panel-head"><h4>${esc(a.title)}</h4>${(isManager()||(role==='معلم'&&a.by===me.name))?`<button type="button" class="action del" data-delete-announcement="${i}">حذف اطلاعیه</button>`:''}</div><p>${esc(a.body)}</p><small>${esc(a.by)} · ${esc(a.at)}</small></article>`).join('')||'<div class="empty">اطلاعیه‌ای ثبت نشده است.</div>');if($('ann'))$('ann').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.announcements.unshift({id:id(),title:f.get('title'),body:f.get('body'),by:me.name,at:new Date().toLocaleString('fa-IR')});save();page()};document.querySelectorAll('[data-delete-announcement]').forEach(b=>b.onclick=()=>{let a=db.announcements[Number(b.dataset.deleteAnnouncement)];if(!a||!(isManager()||(role==='معلم'&&a.by===me.name)))return alert('اجازه حذف این اطلاعیه را ندارید.');if(!confirm('این اطلاعیه حذف شود؟'))return;db.announcements.splice(Number(b.dataset.deleteAnnouncement),1);save();page()})}
// Keep the administrator's original account intact; all newly-created accounts are managed from the administrator panel.
function fileLink(f,prefix=''){if(!f)return '';const href=f.data?esc(f.data):'#',attr=f.data?'':` data-dl-file="${esc(f.id||'')}"`;return `<a href="${href}"${attr} download="${esc(f.name)}">${esc(prefix)}${esc(f.name)}</a>`}
function b64ToBlobUrl(b64,mime){const clean=String(b64||'').replace(/\s+/g,''),bin=atob(clean),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return URL.createObjectURL(new Blob([bytes],{type:mime||'application/octet-stream'}))}
document.addEventListener('click',async e=>{
  const a=e.target&&e.target.closest?e.target.closest('a[data-dl-file]'):null;
  if(!a)return;
  e.preventDefault();
  const fid=a.dataset.dlFile;
  if(!fid){alert('فایل هنوز در حال بارگذاری است. کمی صبر کنید.');return}
  const oldText=a.textContent;
  try{
    a.style.opacity='0.55';a.textContent='در حال دریافت فایل...';
    const res=await rpc('app_get_file',{p_token:sessionToken,p_id:fid});
    const url=b64ToBlobUrl(res.data,res.mime);
    const tmp=document.createElement('a');tmp.href=url;tmp.download=res.name||'file';document.body.appendChild(tmp);tmp.click();tmp.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(err){
    if(String(err.message).includes('SESSION_EXPIRED'))handleSessionExpired();
    else alert('خطا در دریافت فایل: '+err.message);
  }finally{a.style.opacity='';a.textContent=oldText}
});
window.addEventListener('online',()=>{if(me){pollState();scheduleSync()}});
(async function restoreSession(){
  if(!sessionToken||!configReady())return;
  try{
    const res=await rpc('app_get_state',{p_token:sessionToken,p_known_version:0});
    if(res&&res.state&&res.me)applySession({token:sessionToken,me:res.me,state:res.state,version:res.version});
  }catch(err){
    const msg=String(err.message||'');
    if(msg.includes('SESSION_EXPIRED'))cleanupSession();
  }
})();
