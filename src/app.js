import {l, english, serverMessage} from './language.js';
import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';
import { installResidentCards, renderSetters, residentButton } from './residents.js';

const $ = id => document.getElementById(id);
const names = ['',l('一楼',"Floor 1"),l('二楼',"Floor 2"),l('三楼',"Floor 3"),l('四楼',"Floor 4"),l('五楼',"Floor 5"),l('六楼',"Floor 6"),l('七楼',"Floor 7"),l('八楼',"Floor 8"),l('九楼',"Floor 9")];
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
  const m=e?.message || l('请求未成功，请稍后再试。',"The request failed. Please try again.");
  if(/invalid login credentials/i.test(m))return l('账号或口令有误。',"Incorrect handle or password.");
  if(/rate limit|too many/i.test(m))return l('请求较为频繁，请稍后再试。',"Too many requests. Please try again later.");
  if(/failed to fetch|load failed|networkerror/i.test(m))return l('暂时无法连接服务器，请检查网络后重试。',"Could not connect. Check your connection and try again.");
  return serverMessage(m);
}
async function rpc(fn,args={}) {
  const {data,error}=await client.rpc(fn,args); if(error)throw error;return data;
}
function area(title,copy,action=null) {
  const e=tag('div','empty'); e.append(tag('strong','',title),tag('p','',copy));if(action)e.append(action);return e;
}
function date(x){return new Date(x).toLocaleDateString(english?'en':'zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});}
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
  const b=button(english?String(i):names[i],()=>floorLink(i),'floor-btn');b.setAttribute('aria-label',names[i]);b.dataset.floor=i;$('floors').append(b);
  const t=button('',()=>floorLink(i),'tier');t.dataset.floor=i;t.setAttribute('aria-label',l('查看',"View ")+names[i]);
  t.append(tag('span','',String(i).padStart(2,'0')));$('tower').prepend(t);
}
function selectFloor(f) {
  if(dialog.open)dialog.close(); floor=f;qPages=[null];tPages=[null];board=null;refresh();
}
function fromHash(){const m=/^#f([1-9])$/.exec(location.hash);return m?Number(m[1]):1;}
window.addEventListener('hashchange',()=>selectFloor(fromHash()));
function heading() {
  if ($('language-link')) $('language-link').hash=floor===1?'':'f'+floor;
  $('floor-title').textContent=names[floor];document.title=names[floor]+l(' · 九楼论坛'," · Jiulou");
  document.querySelectorAll('[data-floor]').forEach(b=>{
    const on=Number(b.dataset.floor)===floor;b.classList.toggle('sel',on);b.setAttribute('aria-pressed',String(on));
  });
  const account=$('account'), me=board?.me;
  account.textContent=session?(me?.name || l('我的楼层',"My floor")):l('登录 / 注册',"Sign in / Join");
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
  $('new-question').hidden=true;$('new-thread').hidden=true;$('q-scope').textContent=l('所有楼层的试题均可浏览',"Questions on every floor are public.");
  $('t-scope').textContent=l('讨论可见范围随楼层而定',"Discussion access depends on your floor.");$('intro').textContent=l('浏览公开试题，按所在楼层参与讨论。',"Browse public questions and join discussions on your floor.");
}
async function refresh() {
  const ticket=++serial;heading();$('notice').hidden=true;
  if(!board)resetPanels(l('正在读取…',"Loading…"));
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
      if(dialog.open)dialog.close();qPages=[null];tPages=[null];board=null;toast(l('九楼已整体下沉，正在读取新楼层。',"The floors have shifted. Loading the new floor."));return refresh();
    }
    board=result;render();
  }catch(err){
    if(ticket!==serial)return;resetPanels(l('暂时无法读取',"Could not load this floor"));heading();
    const n=$('notice');n.replaceChildren(document.createTextNode(describeError(err)),button(l('重新读取',"Try again"),refresh,'status-link'));n.hidden=false;
  }
}
function pageControls(container,history,items){
  container.replaceChildren(); if(history.length===1 && items.length<=20)return;
  const previous=button(l('上一页',"Previous"),()=>{history.pop();refresh();},'ghost');previous.disabled=history.length===1;
  const next=button(l('下一页',"Next"),()=>{history.push(items[19].id);refresh();},'ghost');next.disabled=items.length<=20;
  container.append(previous,tag('small','',l('第 ',"Page ")+history.length+l(' 页',"")),next);
}
function render() {
  if (!dialog.open) hideResidentCard();
  heading();const b=board, me=b.me,f=b.floors[floor-1];
  profiles.clear();
  if (Array.isArray(b.setters)) {
    for (const person of b.setters) profiles.set(floor+':'+person.number,person);
    renderSetters(setters,b.setters,floor,names);
  } else setters.hidden=true;
  $('intro').textContent=me?(b.can_write?l('你可以在这里答题、发帖，也可以回复同层的讨论。',"You can answer questions, start discussions and reply here."):b.can_read?l('你可以旁听本层讨论。升入本层后即可答题、发言。',"You can read discussions here. Reach this floor to answer or post."):l('本层试题向你开放。到达',"Questions here are public. Discussions open when you reach ")+names[floor-1]+l('后可以旁听讨论。',"."))
    :(floor===1?l('试题向所有人开放。游客可以在一楼旁听，注册后即可发言。',"Anyone can read the questions. Guests can read discussions on Floor 1. Join to take part."):l('你可以浏览本层全部试题。成为',"Questions here are public. Discussions open when you reach ")+names[floor-1]+l('居民后可以旁听讨论。',"."));
  $('stats').replaceChildren();
  for(const [v,label] of [[f.residents,l('本层居民',f.residents===1?"resident":"residents")],[f.active,l('已用计分名额',f.active===1?"scored slot used":"scored slots used")]]){
    const item=tag('span');item.append(tag('b','',String(v)),document.createTextNode(label));$('stats').append(item);
  }
  if(me){const s=tag('span','',names[me.floor]+l('居民 · '," resident · ")+me.points+l(' 分'," pts"));$('stats').append(s);}
  $('q-scope').textContent=b.can_set?l('你可以在本层出题',"You can set questions on this floor."):l('所有楼层的试题均可浏览',"Questions on every floor are public.");
  $('t-scope').textContent=b.can_write?l('你可以发起讨论和回复',"You can start discussions and reply."):b.can_read?l('你可以旁听本层讨论',"You can read discussions here."):l('到达',"Read discussions when you reach ")+names[floor-1]+l('后可旁听',".");
  $('new-question').hidden=!b.can_set;$('new-thread').hidden=!b.can_write;
  const qs=$('questions'),ts=$('threads');qs.replaceChildren();ts.replaceChildren();
  for(const q of b.questions.slice(0,20)) {
    const row=tag('div','row');
    row.append(meta(q.active?l('有效题 · 1 分',"Scored · 1 point"):l('零分题',"Unscored"),q.options.length+l(' 个选项'," options"),q.solved?l('已答对',"Solved"):null,
      b.can_write && Number.isInteger(q.attempts_remaining)?attemptsLabel(q.attempts_remaining):null),
      button(q.title,()=>openQuestion(q),'row-title row-open'),meta(residentButton(q,floor),date(q.created)));
    qs.append(row);
  }
  if(!b.questions.length)qs.append(area(l('还没有试题',"No questions yet"),b.can_set?l('你拥有本层出题权，可以出第一道题。',"You can set the first question here."):l('本层前九名和楼上居民可以在这里出题。',"The top nine residents here and residents from higher floors may set questions.")));
  for(const t of b.threads.slice(0,20)){
    const row=tag('div','row');
    row.append(button(t.title,()=>openThread(t.id),'row-title row-open'),
      meta(residentButton(t,floor),date(t.created),t.replies+l(' 条回复',t.replies===1?" reply":" replies")));
    ts.append(row);
  }
  if(!b.can_read)ts.append(area(l('本层讨论尚未开放给你',"Discussions are beyond your reading floor"),l('试题仍可自由浏览。',"You can still browse the questions.")));
  else if(!b.threads.length)ts.append(area(l('还没有讨论',"No discussions yet"),b.can_write?l('你可以从一个值得切磋的问题开始。',"Start a discussion on a question worth exploring."):me?l('本层居民发起讨论后，你可以在这里旁听。',"Discussions started here will appear here."):l('注册成为一楼居民后，就能发起第一场讨论。',"Join Floor 1 to start a discussion."),!session?button(l('注册入楼',"Join Floor 1"),()=>openAuth(true),'outline'):null));
  pageControls($('q-pages'),qPages,b.questions);pageControls($('t-pages'),tPages,b.threads);
}
function attemptsLabel(remaining) {
  return l(`剩余 ${remaining} 次，共 2 次`,`${remaining} of 2 attempts left`);
}
function openQuestion(q){
  const snapshot=board, f=floor, version=showModal(names[f]+l(' · 试题'," · Question"));
  body.append(meta(q.active?l('有效题 · 1 分',"Scored · 1 point"):l('零分题',"Unscored"),residentButton(q,f)),tag('h3','question-title',q.title));
  const list=tag('div','choice-list');
  q.options.forEach((option,i)=>{
    const label=tag('label','check'), input=tag('input');
    input.type='checkbox';input.value=i+1;
    label.append(input,document.createTextNode((i+1)+'. '+option));list.append(label);
  });
  let remaining=q.attempts_remaining;
  const quota=tag('p','hint');
  const {form,add,go}=makeForm(l('提交答案','Submit answer'),async note=>{
    if (!snapshot.can_write || remaining===0) return;
    const picks=Array.from(list.querySelectorAll('input:checked'),x=>Number(x.value));
    if(!picks.length)throw Error(l('请至少选择一个选项。','Select at least one option.'));
    let result;
    try {
      result=await rpc('jl_answer',{p_id:q.id,p_epoch:snapshot.epoch,p_picks:picks});
    } catch (err) {
      if(version!==modal)return;
      if(err.code==='JL003'){
        dialog.close();toast(describeError(err));await refresh();return;
      }
      if(err.code==='JL002') updateQuota(0);
      await refresh();
      const latest=board?.questions.find(item=>item.id===q.id);
      if(version===modal && latest) updateQuota(latest.attempts_remaining);
      throw err;
    }
    if(version!==modal)return;
    updateQuota(result.attempts_remaining);
    note.textContent=result.correct
      ? (result.gained?l('答对了，本层获得 1 分。','Correct. You earned one point on your floor.'):l('答对了，本次不再计分。','Correct. No additional point this time.'))
      : l('答案不完全正确。','That set of options is incorrect.');
    await refresh();
    if(version!==modal)return;
    const latest=board?.questions.find(item=>item.id===q.id);
    if(latest) updateQuota(latest.attempts_remaining);
    if(result.correct && board?.me?.floor>snapshot.me.floor) note.append(l(' 已升至',' Promoted to ')+names[board.me.floor]+l('。','.'),button(l('前往我的楼层','Go to my floor'),()=>floorLink(board.me.floor),'ghost'));
  });
  function updateQuota(value) {
    remaining=value;
    quota.hidden=!snapshot.can_write || !Number.isInteger(value);
    quota.textContent=quota.hidden?'':attemptsLabel(value);
    const locked=!snapshot.can_write || value===0;
    go.hidden=locked;
    for(const input of list.querySelectorAll('input')) input.disabled=locked;
  }
  updateQuota(remaining);
  add(tag('div','hint',snapshot.can_write?(q.solved?l('你已经答对过这道题。','You have already solved this question.'):q.mine?l('出题人可以试答自己的题。','You can try your own question.'):l('不定项选择，请选出全部正确项。','Select all correct options.')):l('可以阅读所有选项，成为本层居民后即可提交答案。','You can read all options. Reach this floor to submit an answer.')),list,quota);
  body.append(form);
  if(q.mine)body.append(button(l('删除题目','Delete question'),()=>confirmDeleteQuestion(q,snapshot.epoch),'ghost'));
}

function confirmDeleteQuestion(q,epoch){
  const version=showModal(l('删除题目','Delete question'));
  const {form,add}=makeForm(l('确认删除','Confirm deletion'),async ()=>{
    await rpc('jl_delete_question',{p_id:q.id,p_epoch:epoch});
    if(version===modal)dialog.close();
    await refresh();
    toast(l('题目已删除。','Question deleted.'));
  });
  add(tag('h3','question-title',q.title),tag('p','',l('删除后，所有人都无法再查看或回答这道题。','After deletion, nobody can view or answer this question.')));
  if(q.active)add(tag('p','hint',l('这道计分题仍占用你和本层的名额，已获得的积分保留。','This scored question still counts toward your quota and the floor limit. Existing points are retained.')));
  form.querySelector('.form-actions').prepend(button(l('取消','Cancel'),()=>dialog.close(),'outline'));
  body.append(form);
}
function composeQuestion(){
  const f=floor,epoch=board.epoch,version=showModal(l('在',"")+names[f]+l('出题'," · Set a question"));
  const [wt,title]=textField(l('题干',"Question"),'textarea',{rows:3,required:true,maxLength:4000});
  const [wo,options]=textField(l('选项 · 每行一个',"Options · one per line"),'textarea',{rows:6,required:true,placeholder:l('第一个选项\n第二个选项',"First option\nSecond option")});
  const [wa,correct]=textField(l('正确选项的序号',"Correct option numbers"),'text',{required:true,placeholder:l('例如 1、3、5',"e.g. 1, 3, 5")});
  const scored=tag('input');scored.type='checkbox';scored.checked=true;const ws=tag('label','check');ws.append(scored,l('申请作为有效题（1 分）',"Submit as a scored question (1 point)"));
  const {form,add}=makeForm(l('发布试题',"Publish question"),async ()=>{
    const opts=options.value.trim().split(/\r?\n/).map(x=>x.trim());
    const picks=correct.value.trim().split(/[\s、,，]+/).map(Number);
    if(!picks.every(n=>Number.isInteger(n)&&n>=1&&n<=opts.length))throw Error(l('正确序号须对应上面的选项，从 1 开始。',"Enter the numbers of the correct options, starting at 1."));
    const res=await rpc('jl_question',{p_floor:f,p_epoch:epoch,p_title:title.value,p_options:opts,p_answer:picks,p_scored:scored.checked});
    if(version!==modal)return;dialog.close();qPages=[null];await refresh();toast(res.active?l('已发布，有效题 1 分。',"Published as a scored question."):l('已发布，作为零分题保留。',"Published as an unscored question."));
  });add(wt,wo,wa,ws,tag('div','hint',l('每人每层最多 9 道有效题，超额题仍可发布和作答。',"Each resident can have nine scored questions per floor. Further questions can still be published and answered.")));body.append(form);
}
function postForm(f,epoch,parent=null,onDone){
  const [wt,title]=textField(l('标题',"Title"),'text',{required:!parent,maxLength:200});
  const [wb,content]=textField(parent?l('回复',"Reply"):l('正文',"Body"),'textarea',{rows:parent?3:6,required:true,maxLength:20000});
  const {form,add}=makeForm(parent?l('发布回复',"Post reply"):l('发布讨论',"Post discussion"),async ()=>{
    const id=await rpc('jl_post',{p_floor:f,p_epoch:epoch,p_title:parent?null:title.value,p_body:content.value,p_parent:parent});
    await onDone(id);
  });
  if(!parent)add(wt);add(wb);return form;
}
function composeThread(){
  const f=floor, version=showModal(l('在',"")+names[f]+l('发起讨论'," · Start a discussion"));
  body.append(postForm(f,board.epoch,null,async id=>{if(version!==modal)return;tPages=[null];await refresh();await openThread(id);}));
}
async function openThread(id){
  const version=showModal(l('讨论',"Discussion"));body.append(tag('p','hint',l('正在读取…',"Loading…")));
  try{
    const t=await rpc('jl_thread',{p_id:id,p_after:0});if(version!==modal)return;
    body.replaceChildren(meta(names[t.floor],residentButton(t,t.floor),date(t.created)),tag('h3','thread-title',t.title),tag('p','bodytext',t.body),tag('h3','',l('回复',"Reply")));
    const replies=tag('div');body.append(replies);
    const load=button(l('继续读取回复',"Load more replies"),async ()=>{
      load.disabled=true;
      try{const page=await rpc('jl_thread',{p_id:id,p_after:cursor});if(version===modal)append(page.replies);}
      catch(err){toast(describeError(err));}finally{load.disabled=false;}
    });
    let cursor=0;
    function append(items){
      for(const r of items.slice(0,30)){const el=tag('div','reply');el.append(meta(residentButton(r,t.floor),date(r.created)),tag('p','bodytext',r.body));replies.append(el);cursor=r.id;}
      load.hidden=items.length<=30;
    }
    append(t.replies);if(!t.replies.length)replies.append(tag('p','hint',l('暂无回复。',"No replies yet.")));
    body.append(load);
    if(t.can_write)body.append(postForm(t.floor,t.epoch,id,async ()=>{if(version===modal){await refresh();await openThread(id);}}));
  }catch(err){if(version===modal)body.replaceChildren(tag('p','feedback',describeError(err)));}
}
function openRules(){
  showModal(l('九楼的规则',"Rules of Jiulou"));
  const rules=[
    [l('看题、旁听和发言',"Reading and participating"),l('所有人都能看九层楼的全部试题。游客可旁听一楼。注册即为一楼居民，可以在本层及以下答题、发言，再往上一层可以旁听。',"Anyone can read questions on all nine floors. Guests can read Floor 1 discussions. Residents can answer and post on their own floor and below, and read discussions one floor higher.")],
    [l('谁有资格出题',"Who can set questions"),l('每层得分前九名和所有楼上居民都可自愿出题。同分时，先到达本层的人优先。最初是一楼最早到达的九人出题。',"The top nine on a floor and every resident above it can set questions there. Ties go to whoever arrived on that floor first.")],
    [l('怎样得分',"Earning points"),l('在自己居住的楼层，完整选对他人的一道有效题得 1 分。重答、自己的题、楼下的题和零分题都不加分。每个账号每道题最多提交两次，答对和答错都占一次。',"Earn one point the first time you correctly answer another resident’s scored question on your own floor. Choose the complete set of correct options. Each account can submit at most two answers per question. Both correct and incorrect submissions count.")],
    [l('怎样升楼',"Moving up"),l('本层超过九人，并且有人得分达到九分，最高分居民升一楼。同分时按到达本层的次序。每升一人，重新计算，直至各层稳定。',"When a floor has more than nine residents and at least one has nine points, the highest scorer moves up. Ties go to the earliest arrival on that floor. The system repeats until all floors settle.")],
    [l('出题的限额',"Scored question limits"),l('每人每层最多九道有效题，每层最多八十一道。超过个人限额的新题计零分。满额时先比较出题人所在楼层，再比较其本层得分，同等优先级保留较新的题。被挤出的题继续公开，所得分数随之撤销。',"Each resident can have nine scored questions per floor. Each floor holds up to 81. At capacity, the author’s floor and then their score determine priority. At equal priority the newer question wins. Displaced questions stay public and their points are withdrawn.")],
    [l('删除自己的题目',"Deleting your questions"),l('打开自己发布的题目即可删除。删除后题目隐藏，无法再作答。计分题仍占个人和本层名额，已有积分保留，满额替换和整楼下沉时照常结算。已发布的题目暂不支持编辑。',"Open a question you published to delete it. Deletion hides it and closes submissions. A scored question still uses a personal and floor slot, and existing points are retained. Normal replacement and floor-shift rules still apply. Published questions cannot be edited.")],
    [l('九楼满员之后',"When the top floor fills"),l('第十人进入九楼时，整栋楼下降一层。按老九楼分数和到达次序选出一人进入新九楼。原一楼试题归零，原二楼试题和分数随层下移，两层讨论合并。',"When the tenth resident reaches Floor 9, the tower shifts down. The highest scorer from the old Floor 9 takes the new top spot, with arrival order breaking ties. Old Floor 1 questions lose their points. Floor 2 questions and points move down, and the two discussion areas merge.")]
  ];
  for(const [h,p] of rules){const el=tag('section','rule');el.append(tag('h3','',h),tag('p','',p));body.append(el);}
}
function openAuth(register=false) {
  if(session){
    showModal(l('我的楼层',"My floor"));const me=board?.me;
    if(me){const name=tag('h3','thread-title');name.append(residentButton(me,floor));body.append(name,tag('p','',names[me.floor]+l('居民 · 本层 '," resident · ")+me.points+l(' 分 · 第 '," pts · rank ")+me.rank+l(' 名',"")),button(l('前往',"Go to ")+names[me.floor],()=>floorLink(me.floor)));}
    const signout=button(l('退出登录',"Sign out"),async()=>{signout.disabled=true;const {error}=await client.auth.signOut({scope:'local'});if(error){signout.disabled=false;toast(describeError(error));}else{dialog.close();toast(l('已退出登录。',"Signed out."));}},'ghost');
    body.append(signout);return;
  }
  const version=showModal(register?l('注册入楼',"Join Floor 1"):l('居民登录',"Resident sign-in"));const tabs=tag('div','tabs');
  for(const [label,mode] of [[l('登录',"Sign in"),false],[l('注册',"Join"),true]]){
    const b=button(label,()=>openAuth(mode),'');b.setAttribute('aria-pressed',String(mode===register));tabs.append(b);
  }
  body.append(tabs);
  const [wh,handle]=textField(l('账号',"Handle"),'text',{required:true,autoComplete:'username',minLength:3,maxLength:32,pattern:'[a-zA-Z0-9][a-zA-Z0-9_]{2,31}',placeholder:l('3–32 位字母、数字或下划线',"3–32 letters, digits or underscores")});
  const [wp,pass]=textField(l('口令',"Password"),'password',{required:true,autoComplete:register?'new-password':'current-password',minLength:register?10:1,placeholder:register?l('至少 10 个字符',"At least 10 characters"):''});
  const [wn,nick]=textField(l('公开昵称（选填）',"Public nickname (optional)"),'text',{maxLength:40,autoComplete:'nickname'});
  const {form,add}=makeForm(register?l('注册并进入一楼',"Join Floor 1"):l('登录',"Sign in"),async note=>{
    const account=handle.value.trim().toLowerCase(),password=pass.value;
    if(register){
      const r=await fetch(config.url+'/functions/v1/jl-register',{method:'POST',headers:{
        'Content-Type':'application/json',apikey:config.key,'Accept-Language':english?'en':'zh',Authorization:'Bearer '+config.registrationKey},
        body:JSON.stringify({handle:account,password,nickname:nick.value.trim()})});
      const message=(await r.json().catch(()=>({}))).message;if(!r.ok)throw Error(message || l('注册服务暂时无法连接。',"Could not reach registration. Please try again."));
      note.textContent=l('账号已建立，正在登录。',"Account created. Signing in.");
    }
    const {error}=await client.auth.signInWithPassword({email:account+'@residents.jiulou.invalid',password});
    if(error)throw error;if(version===modal)dialog.close();toast(register?l('欢迎来到一楼。',"Welcome to Floor 1."):l('已登录。',"Signed in."));
  });
  add(wh,wp);if(register)add(wn,tag('p','hint',l('请保存账号与口令，当前没有邮件找回。同一网络地址每小时可注册一个新账号。',"Keep your handle and password. There is no email recovery. One new account per network address per hour.")));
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
