// Public profiles are addressed by resident number, which also distinguishes namesakes.
export function residentLabel(person) {
  return person.name+' #'+person.number;
}

export function residentButton(person, floor) {
  const el=document.createElement('button');
  el.type='button';
  el.className='resident-name';
  el.dataset.resident=person.number;
  el.dataset.viewingFloor=floor;
  el.textContent=residentLabel(person);
  el.setAttribute('aria-label',el.textContent+'，查看居民资料');
  return el;
}

export function renderSetters(container, people, floor, names) {
  const summary=document.createElement('summary');
  summary.textContent='有出题权的居民 · '+people.length+' 位';
  const list=document.createElement('div');
  list.className='setter-list';
  let group, lastFloor;
  for (const person of people) {
    if (person.floor!==lastFloor) {
      group=document.createElement('div');
      group.className='setter-group';
      const label=document.createElement('span');
      label.className='setter-level';
      label.textContent=names[person.floor];
      group.append(label);
      list.append(group);
      lastFloor=person.floor;
    }
    group.append(residentButton(person,floor));
  }
  if (!people.length) list.textContent='这一层暂时没有居民拥有出题权。';
  container.replaceChildren(summary,list);
  container.hidden=false;
}

export function installResidentCards(names,lookup) {
  const card=document.createElement('aside');
  card.id='resident-card';
  card.className='resident-card';
  card.setAttribute('role','tooltip');
  let anchor=null, hideTimer;
  function hide() {
    clearTimeout(hideTimer);
    anchor?.removeAttribute('aria-describedby');
    anchor=null;
    card.remove();
  }
  function position() {
    if (!anchor) return;
    const rect=anchor.getBoundingClientRect();
    const width=document.documentElement.clientWidth, height=window.innerHeight, gap=6;
    if (!anchor.isConnected || rect.bottom<=0 || rect.top>=height) return hide();
    const left=Math.max(8,Math.min(rect.left,width-card.offsetWidth-8));
    const below=rect.bottom+gap, above=rect.top-gap-card.offsetHeight;
    card.style.left=left+'px';
    card.style.top=Math.max(8,Math.min(below+card.offsetHeight<=height-8 ? below : above,height-card.offsetHeight-8))+'px';
  }
  function display(person, floor) {
    const title=document.createElement('strong');
    title.textContent=residentLabel(person);
    const standing=document.createElement('p');
    standing.textContent=names[person.floor]+'居民 · '+person.points+' 分 · 所在楼层第 '+person.rank+' 名';
    const details=document.createElement('dl');
    const highest=person.highest_set_floor;
    const range=highest===0 ? '暂无' : highest===1 ? names[1] : '一楼至'+names[highest];
    const fields=[
      ['可出题楼层',range],
      [names[floor]+'出题权',highest>=floor?'有':'无'],
      [names[floor]+'有效题',person.active_questions+' 道']
    ];
    for (const [key,value] of fields) {
      const dt=document.createElement('dt'), dd=document.createElement('dd');
      dt.textContent=key; dd.textContent=value;
      details.append(dt,dd);
    }
    card.replaceChildren(title,standing,details);
  }
  async function show(el) {
    clearTimeout(hideTimer);
    if (anchor===el) return;
    hide();
    anchor=el;
    const floor=Number(el.dataset.viewingFloor);
    el.setAttribute('aria-describedby',card.id);
    card.textContent='正在读取居民信息…';
    (el.closest('dialog[open]') || document.body).append(card);
    position();
    try {
      const person=await lookup(Number(el.dataset.resident),floor);
      if (anchor!==el) return;
      if (person) display(person,floor);
      else card.textContent='暂无这位居民的信息。';
    } catch {
      if (anchor!==el) return;
      card.textContent='暂时无法读取居民信息。';
    }
    position();
  }
  function leave() {clearTimeout(hideTimer);hideTimer=setTimeout(hide,160);}
  const trigger=target=>target?.closest?.('[data-resident]');
  document.addEventListener('pointerover',e=>{
    if (e.pointerType==='touch') return;
    if (card.contains(e.target)) clearTimeout(hideTimer);
    const el=trigger(e.target);
    if (el) show(el);
  });
  document.addEventListener('pointerout',e=>{
    if (e.pointerType==='touch' || !anchor) return;
    if ((anchor.contains(e.target)||card.contains(e.target)) &&
        !anchor.contains(e.relatedTarget) && !card.contains(e.relatedTarget)) leave();
  });
  document.addEventListener('focusin',e=>{
    const el=trigger(e.target);
    if (el) show(el);
    else if (!card.contains(e.target)) hide();
  });
  document.addEventListener('focusout',e=>{
    if (anchor===e.target && !card.contains(e.relatedTarget)) leave();
  });
  document.addEventListener('click',e=>{
    const el=trigger(e.target);
    if (el?.classList.contains('resident-name')) show(el);
  });
  document.addEventListener('pointerdown',e=>{
    if (anchor && !anchor.contains(e.target) && !card.contains(e.target)) hide();
  });
  document.addEventListener('keydown',e=>{
    if (anchor && e.key==='Escape') {e.preventDefault();e.stopPropagation();hide();}
  },true);
  document.addEventListener('scroll',position,true);
  window.addEventListener('resize',position);
  return hide;
}
