import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

let db;
const uid = i => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
async function value(sql, args = []) {
  const {rows} = await db.query(sql, args);
  return Object.values(rows[0])[0];
}
async function as(i) {
  await db.exec('reset role');
  await value("select set_config('request.jwt.claim.sub',$1,false)", [i ? uid(i) : '']);
  await db.exec('set role ' + (i ? 'authenticated' : 'anon'));
}
async function enroll(i) {
  await db.exec('reset role');
  await value('select jl_reserve_signup($1,$2)',[i.toString(16).padStart(64,'0'),uid(i)]);
  await db.query('insert into auth.users values ($1)',[uid(i)]);
  await as(i);
  await value('select jl_join($1)', ['居民'+i]);
}
const board = f => value('select jl_board($1)', [f]);
const ask = (f, title, active=true, options=['甲','乙','丙'], answers=[1,3]) =>
  value('select jl_question($1,0,$2,$3,$4,$5)',[f,title,options,answers,active]);
const answer = (id,picks=[3,1]) => value('select jl_answer($1,0,$2)',[id,picks]);
const remove = (id,epoch=0) => value('select jl_delete_question($1,$2)',[id,epoch]);
async function fresh() {
  await db.exec("reset role; truncate jiulou.signup_windows,jiulou.posts,jiulou.answer_attempts,jiulou.solves,jiulou.questions,jiulou.members,auth.users restart identity; update jiulou.state set epoch=0;");
}
before(async () => {
  db = new PGlite();
  const migrations = await readdir(new URL('../supabase/migrations/',import.meta.url));
  for (const file of ['tests/auth-fixture.sql', ...migrations.filter(f=>f.endsWith('.sql')).sort().map(f=>'supabase/migrations/'+f)]) {
    if (file.endsWith('_author_question_deletion.sql')) {
      await enroll(1); await ask(1,'升级前的试题'); await enroll(2); await answer(1);
      await db.exec('reset role');
    }
    await db.exec(await readFile(new URL('../'+file,import.meta.url),'utf8'));
  }
});
after(async () => db?.close());

test('升级前已发布的题仍可见，已得积分和剩余答题次数均保留', async () => {
  await as(2);
  const b=await board(1);
  assert.equal(b.questions[0].title,'升级前的试题');
  assert.equal(b.questions[0].attempts_remaining,1);
  assert.equal(b.me.points,1);
  await as(1); await remove(1);
  await as(2); assert.equal((await board(1)).me.points,1);
});

test('仅原作者可删题；失去出题权后仍可删除，重试不会退还名额或扣分', async () => {
  await fresh();
  for(let i=1;i<=10;i++) await enroll(i);
  await as(9);
  const scored=(await ask(1,'本层计分题')).id;
  for(let i=1;i<9;i++) await ask(1,'计分题'+i);
  const practice=(await ask(1,'零分题',false)).id;
  await as(null); await assert.rejects(remove(scored),/permission denied/);
  await as(10); await answer(scored);
  await assert.rejects(remove(scored),{code:'JL003'});
  await as(9); assert.equal((await board(1)).can_set,false);
  for(const epoch of [99,null]) await assert.rejects(remove(scored,epoch),/下沉/);
  for(const id of [scored,practice]) {
    for(let attempt=0;attempt<2;attempt++) assert.deepEqual(await remove(id),{id,deleted:true});
  }
  for(const viewer of [null,9,10]){
    await as(viewer);
    const b=await value('select jl_board_with_residents(1)');
    assert.equal(b.questions.length,8);
    assert.equal(b.questions.some(q=>q.id===scored || q.id===practice),false);
    assert.deepEqual(b.questions,(await board(1)).questions);
    assert.equal(b.floors[0].active,9);
    if(viewer===10)assert.equal(b.me.points,1);
  }
  await assert.rejects(answer(scored),{code:'JL003'});
  await db.exec('reset role');
  assert.equal(await value('select attempts_used from jiulou.answer_attempts where question=$1',[scored]),1);
  assert.equal(await value('select count(*)::int from jiulou.questions where deleted_at is not null'),2);
  // Restore setting rights; the deleted scored question still occupies the ninth slot.
  await db.query('update jiulou.members set floor=2 where id=$1',[uid(9)]);
  await as(9); assert.equal((await ask(1,'删除后的新题')).active,false);
  const profile=await value('select jl_residents(1,9)');
  assert.equal(profile[0].active_questions,9);
});

test('隐藏过滤在分页之前执行，整页删除后仍能读到下一道公开题', async () => {
  await fresh(); await enroll(1);
  for(let i=1;i<=44;i++) {
    const q=await ask(1,'第'+i+'题',false);
    if(i>=23) await remove(q.id);
  }
  await as(null);
  const page=(await board(1)).questions;
  assert.deepEqual(page.map(q=>q.id),Array.from({length:21},(_,i)=>22-i));
  const next=await value('select jl_board(1,$1,null)',[page[19].id]);
  assert.deepEqual(next.questions.map(q=>q.id),[2,1]);
});

test('游客能看全部试题、一楼正文与回复，直接访问二楼讨论也受限', async () => {
  await fresh(); await enroll(1);
  await value('select jl_post(1,0,$1,$2)', ['开题','一楼正文']);
  await value("select jl_post(1,0,null,'回复',1)");
  await db.exec("reset role; update jiulou.members set floor=2");
  const second = await value("select jl_post(2,0,'二楼','二楼正文')");
  await ask(2,'测试题');
  await as(null);
  assert.equal((await board(2)).questions.length,1);
  assert.equal((await board(2)).questions[0].answer,undefined);
  assert.equal((await board(2)).threads.length,0);
  assert.equal((await value("select jl_thread(1)")).replies.length,1);
  await assert.rejects(value("select jl_thread($1)",[second]),/不可访问/);
  await assert.rejects(value("select jl_post(1,0,'游客','内容')"),/permission denied/);
  await enroll(2);
  assert.equal((await board(2)).can_read,true);
  assert.equal((await board(3)).can_read,false);
  await assert.rejects(value("select jl_post(2,0,'标题','正文')"),/不能/);
  await assert.rejects(answer(1),/才能答题/);
  await assert.rejects(db.exec('select answer from jiulou.questions'),/permission denied/);
  await assert.rejects(db.exec("update jiulou.members set floor=9"),/permission denied/);
});

test('一楼第十人靠答题挤进前九；集合判分，自己的题、重复答对、零分题均不加分', async () => {
  await fresh();
  for(let i=1;i<=10;i++) await enroll(i);
  assert.equal((await board(1)).can_set,false);
  await assert.rejects(ask(1,'越权出题'),/前九/);
  await as(1);
  const options=Array.from({length:98},(_,i)=>'选项'+(i+1));
  await ask(1,'98 项多选',true,options,[2,98]);
  assert.equal((await answer(1,[98,2])).gained,false);
  await as(10);
  assert.equal((await answer(1,[2])).correct,false);
  assert.equal((await answer(1,[98,2])).gained,true);
  await assert.rejects(answer(1,[2,98]), {code:'JL002'});
  assert.equal((await board(1)).can_set,true);
  await ask(1,'练习',false);
  await as(2); assert.equal((await answer(2)).gained,false);
  await as(9); assert.equal((await board(1)).can_set,false);
});

test('两个有效提交用尽本账号本题的机会；错答、练习和自己的题也计次', async () => {
  await fresh(); await enroll(1);
  const scored=(await ask(1,'计分题')).id;
  const practice=(await ask(1,'练习题',false)).id;
  const remaining = async id => (await value('select jl_board_with_residents(1)')).questions
    .find(q=>q.id===id).attempts_remaining;
  await as(null); assert.equal(await remaining(scored),null);
  await as(1); assert.equal(await remaining(scored),2);
  assert.equal((await answer(scored)).attempts_remaining,1);
  assert.deepEqual(await answer(scored),{correct:true,gained:false,attempts_remaining:0});
  await assert.rejects(answer(scored),{code:'JL002'});
  await enroll(2);
  for (const invalid of [[],[4]]) await assert.rejects(answer(scored,invalid),/有效的选项/);
  await assert.rejects(value('select jl_answer($1,99,array[1])',[scored]),/下沉/);
  assert.equal(await remaining(scored),2);
  assert.deepEqual(await answer(scored,[1]),{correct:false,gained:false,attempts_remaining:1});
  assert.equal((await answer(scored,[2])).attempts_remaining,0);
  await assert.rejects(answer(scored),{code:'JL002'});
  assert.equal((await board(1)).me.points,0);
  assert.equal(await remaining(scored),0);
  assert.equal(await remaining(practice),2);
  await answer(practice,[1]);
  assert.deepEqual(await answer(practice),{correct:true,gained:false,attempts_remaining:0});
  await assert.rejects(answer(practice),{code:'JL002'});
  await enroll(3);
  assert.deepEqual(await answer(scored),{correct:true,gained:true,attempts_remaining:1});
  assert.deepEqual(await answer(scored),{correct:true,gained:false,attempts_remaining:0});
  assert.equal((await board(1)).me.points,1);
  await assert.rejects(db.exec('select * from jiulou.answer_attempts'),/permission denied/);
});

test('升级前的已答对记录保留积分并计作一次；楼上居民试答仍使用同一限额', async () => {
  await fresh(); await enroll(1);
  const q=(await ask(1,'历史题')).id;
  await enroll(2); await enroll(3);
  await db.exec('reset role');
  await db.query('insert into jiulou.solves(member,question,credited) values($1,$2,true)',[uid(2),q]);
  await db.query('update jiulou.members set floor=2 where id=$1',[uid(3)]);
  await as(2);
  const b=await board(1);
  assert.equal(b.questions[0].attempts_remaining,1);
  assert.equal(b.questions[0].solved,true);
  assert.equal(b.me.points,1);
  assert.deepEqual(await answer(q),{correct:true,gained:false,attempts_remaining:0});
  await assert.rejects(answer(q),{code:'JL002'});
  assert.equal((await board(1)).me.points,1);
  await as(3);
  assert.equal((await board(1)).questions[0].attempts_remaining,2);
  await answer(q,[1]); assert.deepEqual(await answer(q),{correct:true,gained:false,attempts_remaining:0});
  await assert.rejects(answer(q),{code:'JL002'});
});

test('满九人有人达标仍等待；第十人触发最高分优先，下一人触发下一名', async () => {
  await fresh();
  for(let i=1;i<=9;i++) await enroll(i);
  await as(3);
  for(let q=1;q<=9;q++) await ask(1,'甲'+q);
  assert.equal((await ask(1,'第十题')).active,false);
  await as(4); const extra=await ask(1,'第十一题');
  for(const i of [1,2]) {await as(i); for(let q=1;q<=9;q++) await answer(q);}
  await answer(extra.id);
  assert.equal((await board(1)).me.floor,1);
  await enroll(10); await as(2);
  assert.equal((await board(2)).me.floor,2);
  assert.equal((await board(2)).me.points,0);
  assert.equal((await board(1)).can_set,true);
  await enroll(11); await as(1);
  assert.equal((await board(2)).me.floor,2);
});

test('同时达标同分，按到本层次序升楼；再调用加入不重复占位', async () => {
  await fresh();
  for(let i=1;i<=9;i++) await enroll(i);
  await as(3); for(let q=1;q<=9;q++) await ask(1,'题'+q);
  for(const i of [2,1]) {await as(i); for(let q=1;q<=9;q++) await answer(q);}
  await enroll(10); await value("select jl_join('重复加入')");
  await as(1); const b=await board(1);
  assert.equal(b.me.floor,2); assert.equal(b.floors[0].residents,9);
});

test('81 道满额后，楼上题顶替低楼低分作者的最早题，历史得分随之撤销', async () => {
  await fresh();
  for(let i=1;i<=10;i++) await enroll(i);
  for(let i=1;i<=9;i++) {
    await as(i); for(let j=1;j<=9;j++) await ask(1,'题'+i+'-'+j);
  }
  await as(10); await answer(1);
  await as(1); await remove(1);
  await as(10); assert.equal((await board(1)).me.points,1);
  assert.equal((await board(1)).floors[0].active,81);
  await db.exec('reset role'); await db.query('update jiulou.members set floor=9 where id=$1',[uid(9)]);
  // Author 9 already has 9 questions: another account from above supplies the challenger.
  await enroll(11); await db.exec('reset role');
  await db.query('update jiulou.members set floor=9 where id=$1',[uid(11)]);
  await as(11); assert.equal((await ask(1,'九楼新题')).active,true);
  await as(10); const b=await board(1);
  assert.equal(b.floors[0].active,81); assert.equal(b.me.points,0);
  const first=await value('select jl_board(1,2,null)');
  assert.deepEqual(first.questions,[]);
  await db.exec('reset role');
  assert.equal(await value('select active from jiulou.questions where id=1'),false);
});

test('九楼第十人触发下沉，老九楼按本层到达顺序决胜，旧题与讨论随楼迁移', async () => {
  await fresh();
  for(let i=1;i<=23;i++) await enroll(i);
  await db.exec('reset role');
  for(let i=1;i<=9;i++) await db.query("update jiulou.members set floor=9,arrived=nextval('jiulou.arrivals') where id=$1",[uid(10-i)]);
  for(let i=10;i<=19;i++) await db.query('update jiulou.members set floor=8 where id=$1',[uid(i)]);
  await db.query('update jiulou.members set floor=2 where id=$1',[uid(20)]);
  await as(20); await ask(2,'原来在二楼'); await value("select jl_post(2,0,'二楼讨论','正文')");
  await as(22); await ask(1,'老一楼的题'); await value("select jl_post(1,0,'老一楼讨论','正文')");
  await as(23); await answer(2);
  await as(1); for(let q=0;q<9;q++) await ask(8,'八楼题'+q);
  await as(20);
  const hidden=(await ask(2,'已删二楼题')).id;
  await remove(hidden);
  await as(10); for(let q=3;q<=11;q++) await answer(q);
  await as(9); const b=await board(1);
  assert.equal(b.epoch,1); assert.equal(b.me.floor,9);
  assert.equal(b.floors[8].residents,1); assert.equal(b.floors[7].residents,9);
  assert.deepEqual(b.questions.map(q=>[q.title,q.active]),[['老一楼的题',false],['原来在二楼',true]]);
  assert.equal(b.floors[0].active,2);
  await as(20); await assert.rejects(remove(hidden,0),/下沉/);
  await remove(hidden,1);
  await assert.rejects(value('select jl_answer($1,1,array[1,3])',[hidden]),{code:'JL003'});
  assert.equal(b.threads.length,2); await as(23); assert.equal((await board(1)).me.points,0);
  await assert.rejects(value("select jl_post(1,0,'旧楼','旧页面')"),/下沉/);
  await assert.rejects(answer(2),/下沉/);
  assert.equal((await board(1)).questions.find(q=>q.id===2).attempts_remaining,1);
  assert.equal((await value('select jl_answer(2,1,array[1,3])')).attempts_remaining,0);
  await assert.rejects(value('select jl_answer(2,1,array[1,3])'),{code:'JL002'});
});

test('各层完整出题名单按楼层、得分、到层先后排列；公开卡片与实际出题资格一致', async () => {
  await fresh();
  for (let i=1; i<=23; i++) await enroll(i);
  await db.exec('reset role');
  // Ten residents at floor two: the tenth can still set questions downstairs.
  for (let i=11; i<=20; i++) await db.query('update jiulou.members set floor=2 where id=$1',[uid(i)]);
  for (let i=21; i<=23; i++) await db.query('update jiulou.members set floor=3 where id=$1',[uid(i)]);
  await as(1); await ask(1,'测试');
  await as(9); await answer(1);
  await as(null);
  const read = f => value('select jl_board_with_residents($1)', [f]);
  const first = await read(1);
  assert.deepEqual(first.setters.map(r=>r.number),[21,22,23,11,12,13,14,15,16,17,18,19,20,9,1,2,3,4,5,6,7,8]);
  const {setters,...legacy} = first;
  assert.deepEqual(legacy,await board(1));
  assert.equal(setters.find(r=>r.number===1).active_questions,1);
  assert.equal(setters.find(r=>r.number===9).points,1);
  assert.equal(setters.find(r=>r.number===20).rank,10);
  const second=await read(2);
  assert.deepEqual(second.setters.map(r=>r.number),[21,22,23,11,12,13,14,15,16,17,18,19]);
  assert.deepEqual((await read(9)).setters,[]);
  const [card]=await value('select jl_residents(2,20)');
  assert.equal(card.highest_set_floor,1);
  assert.deepEqual(Object.keys(card).sort(),['active_questions','floor','highest_set_floor','name','number','points','rank']);
  assert.deepEqual(await value('select jl_residents(1,99999)'),[]);
  for (const i of [1,9,10,11,19,20,21]) {
    await as(i);
    for (const f of [1,2,3,9]) {
      const b=await read(f);
      assert.equal(b.setters.some(r=>r.number===i),b.can_set);
    }
  }
});

test('注册窗口只计一次成功，同地址共享，失败或过期可重试，登录不需要注册名额',async()=>{
  await fresh();
  const key='ab'.repeat(32),reserve=id=>value('select jl_reserve_signup($1,$2)',[key,uid(id)]);
  const release=id=>value('select jl_release_signup($1,$2)',[key,uid(id)]);
  await as(null);await assert.rejects(reserve(1),/permission denied/);
  await as(1);await assert.rejects(reserve(1),/permission denied/);
  await db.exec('reset role; set role service_role');
  assert.equal(await reserve(1),0);
  assert.ok(await reserve(2)>0);
  await release(2);assert.ok(await reserve(2)>0);
  await release(1);assert.equal(await reserve(2),0);
  await db.exec('reset role');
  await assert.rejects(db.query('insert into auth.users(id) values ($1)',[uid(3)]),/registration endpoint/);
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'one@residents.jiulou.invalid',now())",[uid(2)]);
  await release(2);
  const seconds=await reserve(3);assert.ok(seconds>=3590 && seconds<=3600);
  await as(2);assert.equal((await board(1)).me.floor,1);
  await db.exec("reset role; update jiulou.signup_windows set expires_at=now()-interval '1 second'");
  assert.equal(await reserve(3),0);
  await db.exec('begin');await db.query('insert into auth.users(id) values ($1)',[uid(3)]);await db.exec('rollback');
  await release(3);assert.equal(await reserve(4),0);
});
