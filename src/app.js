import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';
import { installResidentCards, renderSetters, residentButton } from './residents.js';

const $ = id => document.getElementById(id);
const names = ['','一楼','二楼','三楼','四楼','五楼','六楼','七楼','八楼','九楼'];
const client = createClient(config.url,config.key,{auth:{storageKey:'jiulou-auth-v1',detectSessionInUrl:false}});
const dialog=$('dialog'), body=$('dialog-body');
let floor=1, board=null, session=null, serial=0, modal=0, toastTimer;
let qPages=[null], tPages=[null];

const setters=document.createElement('details');
setters.className='setters';
setters.open=true;
setters.hidden=true;
$('q-scope').after(setters);
const profiles=new Map();
const hideResidentCard=installResidentCards(names, (number,viewingFloor)=>{
  const key=viewingFloor+':'+number;
  if (!profiles.has(key)) {
    const pending=rpc('jl_residents',{p_floor:viewingFloor,p_number:number}).then(rows=>rows[0]);
    profiles.set(key,pending);
    pending.catch(()=>{if (profiles.get(key)===pending) profiles.delete(key);});
  }
  return profiles.get(key);
});

function tag(name,cls='',text='') {
  const e=document.createElement(name); if(cls)e.className=cls; e.textContent=text; return e;
}
function button(text,run,cls='outline') {
  const b=tag('button',cls,text); b.type='button'; b.addEventListener('click',run); return b;
}
function textField(label,type='text',attrs={}) {
  const wrap=tag('label','field',label), el=tag(type==='textarea'?'textarea':'input');
  if(type!=='textarea') el.type=type;
  Object.assign(el,attrs); wrap.append(el); return [wrap,el];
}
function showModal(title) {
  hideResidentCard();
  modal++; $('dialog-title').textContent=title; body.replaceChildren();
  if(!dialog.open)dialog.showModal(); dialog.scrollTop=0; return modal;
}
function toast(msg) {
  clearTimeout(toastTimer); $('toast').textContent=msg; $('toast').hidden=false;
  toastTimer=setTimeout(()=>{$('toast').hidden=true;},4500);
}
function describeError(e) {
  const m=e?.message || '请求未成功，请稍后再试。';
  if(/invalid login credentials/i.test(m))return '账号或口令有误。';
  if(/rate limit|too many/i.test(m))return '请求较为频繁，请稍后再试。';
  if(/failed to fetch|load failed|networkerror/i.test(m))return '暂时无法连接服务器，请检查网络后重试。';
  return m;
}
async function rpc(fn,args={}) {
  const {data,error}=await client.rpc(fn,args); if(error)throw error;return data;
}
function area(title,copy,action=null) {
  const e=tag('div','empty'); e.append(tag('strong','',title),tag('p','',copy));if(action)e.append(action);return e;
}
function date(x){return new Date(x).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});}
function meta(...values){const e=tag('div','meta');values.filter(Boolean).forEach(x=>e.append(x instanceof Node ? x : tag('span','',x)));return e;}
function makeForm(label,submit) {
  const form=tag('form','form'),note=tag('div','feedback'),actions=tag('div','form-actions'),go=tag('button','primary',label);
  note.setAttribute('role','status');go.type='submit';actions.append(go);form.append(note,actions);
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(go.disabled)return;go.disabled=true;note.textContent='';
    try{await submit(note,go);}catch(err){note.textContent=describeError(err);}finally{go.disabled=false;}
  });
  return {form,add(...nodes){nodes.forEach(n=>form.insertBefore(n,note));},note,go};
}
function floorLink(f){if(location.hash==='#f'+f)selectFloor(f);else location.hash='f'+f;}
for(let i=1;i<=9;i++) {
  const b=button(names[i],()=>floorLink(i),'floor-btn');b.dataset.floor=i;$('floors').append(b);
  const t=button('',()=>floorLink(i),'tier');t.dataset.floor=i;t.setAttribute('aria-label','查看'+names[i]);
  t.append(tag('span','',String(i).padStart(2,'0')));$('tower').prepend(t);
}
function selectFloor(f) {
  if(dialog.open)dialog.close(); floor=f;qPages=[null];tPages=[null];board=null;refresh();
}
function fromHash(){const m=/^#f([1-9])$/.exec(location.hash);return m?Number(m[1]):1;}
window.addEventListener('hashchange',()=>selectFloor(fromHash()));
function heading() {
  $('floor-title').textContent=names[floor];document.title=names[floor]+' · 九楼论坛';
  document.querySelectorAll('[data-floor]').forEach(b=>{
    const on=Number(b.dataset.floor)===floor;b.classList.toggle('sel',on);b.setAttribute('aria-pressed',String(on));
  });
  const account=$('account'), me=board?.me;
  account.textContent=session?(me?.name || '我的楼层'):'登录 / 注册';
  if (session && me) {
    account.dataset.resident=me.number;
    account.dataset.viewingFloor=floor;
  } else {
    delete account.dataset.resident;
    delete account.dataset.viewingFloor;
  }
}
function resetPanels(message) {
  hideResidentCard();profiles.clear();setters.hidden=true;
  board=null;$('stats').replaceChildren();$('questions').replaceChildren(area(message,''));
  $('threads').replaceChildren(area(message,''));$('q-pages').replaceChildren();$('t-pages').replaceChildren();
  $('new-question').hidden=true;$('new-thread').hidden=true;$('q-scope').textContent='所有楼层的试题均可浏览';
  $('t-scope').textContent='讨论可见范围随楼层而定';$('intro').textContent='浏览公开试题，按所在楼层参与讨论。';
}
async function refresh() {
  const ticket=++serial;heading();$('notice').hidden=true;
  if(!board)resetPanels('正在读取…');
  try{
    const args={p_floor:floor,p_before_q:qPages.at(-1),p_before_t:tPages.at(-1)};
    let result;
    try {
      result=await rpc('jl_board_with_residents',args);
    } catch (err) {
      if (!['PGRST202','42883'].includes(err.code)) throw err;
      result=await rpc('jl_board',args);
    }
    if(ticket!==serial)return;
    if(board && result.epoch!==board.epoch){
      if(dialog.open)dialog.close();qPages=[null];tPages=[null];board=null;toast('九楼已整体下沉，正在读取新楼层。');return refresh();
    }
    board=result;render();
  }catch(err){
    if(ticket!==serial)return;resetPanels('暂时无法读取');heading();
    const n=$('notice');n.replaceChildren(document.createTextNode(describeError(err)),button('重新读取',refresh,'status-link'));n.hidden=false;
  }
}
function pageControls(container,history,items){
  container.replaceChildren(); if(history.length===1 && items.length<=20)return;
  const previous=button('上一页',()=>{history.pop();refresh();},'ghost');previous.disabled=history.length===1;
  const next=button('下一页',()=>{history.push(items[19].id);refresh();},'ghost');next.disabled=items.length<=20;
  container.append(previous,tag('small','','第 '+history.length+' 页'),next);
}
function render() {
  if (!dialog.open) hideResidentCard();
  heading();const b=board, me=b.me,f=b.floors[floor-1];
  profiles.clear();
  if (Array.isArray(b.setters)) {
    for (const person of b.setters) profiles.set(floor+':'+person.number,person);
    renderSetters(setters,b.setters,floor,names);
  } else setters.hidden=true;
  $('intro').textContent=me?(b.can_write?'你可以在这里答题、发帖，也可以回复同层的讨论。':b.can_read?'你可以旁听本层讨论。升入本层后即可答题、发言。':'本层试题向你开放。到达'+names[floor-1]+'后可以旁听讨论。')
    :(floor===1?'试题向所有人开放。游客可以在一楼旁听，注册后即可发言。':'你可以浏览本层全部试题。成为'+names[floor-1]+'居民后可以旁听讨论。');
  $('stats').replaceChildren();
  for(const [v,label] of [[f.residents,'本层居民'],[f.active,'有效试题']]){
    const item=tag('span');item.append(tag('b','',String(v)),document.createTextNode(label));$('stats').append(item);
  }
  if(me){const s=tag('span','',names[me.floor]+'居民 · '+me.points+' 分');$('stats').append(s);}
  $('q-scope').textContent=b.can_set?'你可以在本层出题':'所有楼层的试题均可浏览';
  $('t-scope').textContent=b.can_write?'你可以发起讨论和回复':b.can_read?'你可以旁听本层讨论':'到达'+names[floor-1]+'后可旁听';
  $('new-question').hidden=!b.can_set;$('new-thread').hidden=!b.can_write;
  const qs=$('questions'),ts=$('threads');qs.replaceChildren();ts.replaceChildren();
  for(const q of b.questions.slice(0,20)) {
    const row=tag('div','row');
    row.append(meta(q.active?'有效题 · 1 分':'零分题',q.options.length+' 个选项',q.solved?'已答对':null),
      button(q.title,()=>openQuestion(q),'row-title row-open'),meta(residentButton(q,floor),date(q.created)));
    qs.append(row);
  }
  if(!b.questions.length)qs.append(area('还没有试题',b.can_set?'你拥有本层出题权，可以出第一道题。':'本层前九名和楼上居民可以在这里出题。'));
  for(const t of b.threads.slice(0,20)){
    const row=tag('div','row');
    row.append(button(t.title,()=>openThread(t.id),'row-title row-open'),
      meta(residentButton(t,floor),date(t.created),t.replies+' 条回复'));
    ts.append(row);
  }
  if(!b.can_read)ts.append(area('本层讨论尚未开放给你','试题仍可自由浏览。'));
  else if(!b.threads.length)ts.append(area('还没有讨论',b.can_write?'你可以从一个值得切磋的问题开始。':me?'本层居民发起讨论后，你可以在这里旁听。':'注册成为一楼居民后，就能发起第一场讨论。',!session?button('注册入楼',()=>openAuth(true),'outline'):null));
  pageControls($('q-pages'),qPages,b.questions);pageControls($('t-pages'),tPages,b.threads);
}
function openQuestion(q){
  const snapshot=board, f=floor, version=showModal(names[f]+' · 试题');
  body.append(meta(q.active?'有效题 · 1 分':'零分题',residentButton(q,f)),tag('h3','question-title',q.title));
  const {form,add,go}=makeForm('提交答案',async note=>{
    const picks=Array.from(list.querySelectorAll('input:checked'),x=>Number(x.value));
    if(!picks.length)throw Error('请至少选择一个选项。');
    const result=await rpc('jl_answer',{p_id:q.id,p_epoch:snapshot.epoch,p_picks:picks});
    if(version!==modal)return;
    const oldFloor=snapshot.me.floor;
    note.textContent=result.correct?(result.gained?'答对了，本层获得 1 分。':'答对了，本次不再计分。'):'答案不完全正确，可以重新选择。';
    await refresh();
    if(result.correct && board?.me.floor>oldFloor && version===modal)note.append(' 已升至'+names[board.me.floor]+'。',button('前往我的楼层',()=>floorLink(board.me.floor),'ghost'));
  });
  const list=tag('div','choice-list');
  q.options.forEach((x,i)=>{const label=tag('label','check'),input=tag('input');input.type='checkbox'; input.value=i+1;input.disabled=!snapshot.can_write;label.append(input,document.createTextNode((i+1)+'. '+x));list.append(label);});
  add(tag('div','hint',snapshot.can_write?(q.solved?'你已经答对过这道题。':q.mine?'出题人可以试答自己的题。':'不定项选择，请选出全部正确项。'):'可以阅读所有选项，成为本层居民后即可提交答案。'),list);
  if(!snapshot.can_write)go.hidden=true;body.append(form);
}
function composeQuestion(){
  const f=floor,epoch=board.epoch,version=showModal('在'+names[f]+'出题');
  const [wt,title]=textField('题干','textarea',{rows:3,required:true,maxLength:4000});
  const [wo,options]=textField('选项 · 每行一个','textarea',{rows:6,required:true,placeholder:'第一个选项\n第二个选项'});
  const [wa,correct]=textField('正确选项的序号','text',{required:true,placeholder:'例如 1、3、5'});
  const scored=tag('input');scored.type='checkbox';scored.checked=true;const ws=tag('label','check');ws.append(scored,'申请作为有效题（1 分）');
  const {form,add}=makeForm('发布试题',async ()=>{
    const opts=options.value.trim().split(/\r?\n/).map(x=>x.trim());
    const picks=correct.value.trim().split(/[\s、,，]+/).map(Number);
    if(!picks.every(n=>Number.isInteger(n)&&n>=1&&n<=opts.length))throw Error('正确序号须对应上面的选项，从 1 开始。');
    const res=await rpc('jl_question',{p_floor:f,p_epoch:epoch,p_title:title.value,p_options:opts,p_answer:picks,p_scored:scored.checked});
    if(version!==modal)return;dialog.close();qPages=[null];await refresh();toast(res.active?'已发布，有效题 1 分。':'已发布，作为零分题保留。');
  });add(wt,wo,wa,ws,tag('div','hint','每人每层最多 9 道有效题，超额题仍可发布和作答。'));body.append(form);
}
function postForm(f,epoch,parent=null,onDone){
  const [wt,title]=textField('标题','text',{required:!parent,maxLength:200});
  const [wb,content]=textField(parent?'回复':'正文','textarea',{rows:parent?3:6,required:true,maxLength:20000});
  const {form,add}=makeForm(parent?'发布回复':'发布讨论',async ()=>{
    const id=await rpc('jl_post',{p_floor:f,p_epoch:epoch,p_title:parent?null:title.value,p_body:content.value,p_parent:parent});
    await onDone(id);
  });
  if(!parent)add(wt);add(wb);return form;
}
function composeThread(){
  const f=floor, version=showModal('在'+names[f]+'发起讨论');
  body.append(postForm(f,board.epoch,null,async id=>{if(version!==modal)return;tPages=[null];await refresh();await openThread(id);}));
}
async function openThread(id){
  const version=showModal('讨论');body.append(tag('p','hint','正在读取…'));
  try{
    const t=await rpc('jl_thread',{p_id:id,p_after:0});if(version!==modal)return;
    body.replaceChildren(meta(names[t.floor],residentButton(t,t.floor),date(t.created)),tag('h3','thread-title',t.title),tag('p','bodytext',t.body),tag('h3','','回复'));
    const replies=tag('div');body.append(replies);
    const load=button('继续读取回复',async ()=>{
      load.disabled=true;
      try{const page=await rpc('jl_thread',{p_id:id,p_after:cursor});if(version===modal)append(page.replies);}
      catch(err){toast(describeError(err));}finally{load.disabled=false;}
    });
    let cursor=0;
    function append(items){
      for(const r of items.slice(0,30)){const el=tag('div','reply');el.append(meta(residentButton(r,t.floor),date(r.created)),tag('p','bodytext',r.body));replies.append(el);cursor=r.id;}
      load.hidden=items.length<=30;
    }
    append(t.replies);if(!t.replies.length)replies.append(tag('p','hint','暂无回复。'));
    body.append(load);
    if(t.can_write)body.append(postForm(t.floor,t.epoch,id,async ()=>{if(version===modal){await refresh();await openThread(id);}}));
  }catch(err){if(version===modal)body.replaceChildren(tag('p','feedback',describeError(err)));}
}
function openRules(){
  showModal('九楼的规则');
  const rules=[
    ['看题、旁听和发言','所有人都能看九层楼的全部试题。游客可旁听一楼。注册即为一楼居民，可以在本层及以下答题、发言，再往上一层可以旁听。'],
    ['谁有资格出题','每层得分前九名和所有楼上居民都可自愿出题。同分时，先到达本层的人优先。最初是一楼最早到达的九人出题。'],
    ['怎样得分','在自己居住的楼层，完整选对他人的一道有效题得 1 分。重答、自己的题、楼下的题和零分题都不加分。答错后可以重试。'],
    ['怎样升楼','本层超过九人，并且有人得分达到九分，最高分居民升一楼。同分时按到达本层的次序。每升一人，重新计算，直至各层稳定。'],
    ['出题的限额','每人每层最多九道有效题，每层最多八十一道。超过个人限额的新题计零分。满额时先比较出题人所在楼层，再比较其本层得分，同等优先级保留较新的题。被挤出的题继续公开，所得分数随之撤销。'],
    ['九楼满员之后','第十人进入九楼时，整栋楼下降一层。按老九楼分数和到达次序选出一人进入新九楼。原一楼试题归零，原二楼试题和分数随层下移，两层讨论合并。']
  ];
  for(const [h,p] of rules){const el=tag('section','rule');el.append(tag('h3','',h),tag('p','',p));body.append(el);}
}
function openAuth(register=false) {
  if(session){
    showModal('我的楼层');const me=board?.me;
    if(me){const name=tag('h3','thread-title');name.append(residentButton(me,floor));body.append(name,tag('p','',names[me.floor]+'居民 · 本层 '+me.points+' 分 · 第 '+me.rank+' 名'),button('前往'+names[me.floor],()=>floorLink(me.floor)));}
    const signout=button('退出登录',async()=>{signout.disabled=true;const {error}=await client.auth.signOut({scope:'local'});if(error){signout.disabled=false;toast(describeError(error));}else{dialog.close();toast('已退出登录。');}},'ghost');
    body.append(signout);return;
  }
  const version=showModal(register?'注册入楼':'居民登录');const tabs=tag('div','tabs');
  for(const [label,mode] of [['登录',false],['注册',true]]){
    const b=button(label,()=>openAuth(mode),'');b.setAttribute('aria-pressed',String(mode===register));tabs.append(b);
  }
  body.append(tabs);
  const [wh,handle]=textField('账号','text',{required:true,autoComplete:'username',minLength:3,maxLength:32,pattern:'[a-zA-Z0-9][a-zA-Z0-9_]{2,31}',placeholder:'3–32 位字母、数字或下划线'});
  const [wp,pass]=textField('口令','password',{required:true,autoComplete:register?'new-password':'current-password',minLength:register?10:1,placeholder:register?'至少 10 个字符':''});
  const [wn,nick]=textField('公开昵称（选填）','text',{maxLength:40,autoComplete:'nickname'});
  const {form,add}=makeForm(register?'注册并进入一楼':'登录',async note=>{
    const account=handle.value.trim().toLowerCase(),password=pass.value;
    if(register){
      const r=await fetch(config.url+'/functions/v1/jl-register',{method:'POST',headers:{
        'Content-Type':'application/json',apikey:config.key,Authorization:'Bearer '+config.registrationKey},
        body:JSON.stringify({handle:account,password,nickname:nick.value.trim()})});
      const message=(await r.json().catch(()=>({}))).message;if(!r.ok)throw Error(message || '注册服务暂时无法连接。');
      note.textContent='账号已建立，正在登录。';
    }
    const {error}=await client.auth.signInWithPassword({email:account+'@residents.jiulou.invalid',password});
    if(error)throw error;if(version===modal)dialog.close();toast(register?'欢迎来到一楼。':'已登录。');
  });
  add(wh,wp);if(register)add(wn,tag('p','hint','注册无需邮箱。请保存账号与口令，当前未提供邮件找回。'));
  body.append(form);
}
$('rules').onclick=openRules;$('account').onclick=()=>openAuth(false);$('new-question').onclick=composeQuestion;$('new-thread').onclick=composeThread;
$('close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{hideResidentCard();modal++;body.replaceChildren();});
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
floor=fromHash();
let identity;
client.auth.onAuthStateChange((event,next)=>{
  const previous=identity;session=next;identity=next?.user.id || null;
  if(previous===identity && event!=='INITIAL_SESSION')return;
  // Run RPCs after the client has released its auth-state lock.
  setTimeout(async()=>{
    if(identity!==(next?.user.id || null))return;
    if(dialog.open)dialog.close();board=null;qPages=[null];tPages=[null];
    if(next){
      try{await rpc('jl_join',{p_name:next.user.user_metadata?.nickname || ''});}
      catch(err){toast(describeError(err));}
    }
    await refresh();
  },0);
});
window.addEventListener('focus',()=>{if(!dialog.open && identity!==undefined)refresh();});
