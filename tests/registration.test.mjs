import assert from 'node:assert/strict';
import {test} from 'node:test';
import {register} from '../supabase/functions/jl-register/register.ts';
import {readFile} from 'node:fs/promises';
import {config} from '../docs/config.js';

test('Machine connection parameters match the browser',async()=>{
  assert.deepEqual(JSON.parse(await readFile(new URL('../docs/connection.json',import.meta.url))),config);
});
test('Registration shares one normalized address across clients and releases rejected handles',async()=>{
  let lease,authBody,delay=0,duplicate=false,released=0,lookups=0;
  const api=async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if(url.endsWith('jl_reserve_signup')){lease=body;lookups++;return Response.json(delay);}
    if(url.endsWith('jl_release_signup')){assert.deepEqual(body,lease);released++;return Response.json(null);}
    assert.ok(url.endsWith('/admin/users'));authBody=body;
    return duplicate?Response.json({code:'email_exists'},{status:422}):Response.json({id:body.id});
  };
  const signup=(headers,body={handle:'sample_42',password:'disposable-test-password'})=>register(
    new Request('https://test.invalid/register',{method:'POST',headers:{'content-type':'application/json','accept-language':'en',...headers},
      body:JSON.stringify(body)}),'https://test.invalid','test-only',api);
  assert.equal((await signup({})).status,503);
  assert.equal((await signup({},{})).status,400);assert.equal(lookups,0);
  assert.equal((await signup({'cf-connecting-ip':'192.0.2.1'})).status,201);
  const key=lease.p_key;assert.match(key,/^[0-9a-f]{64}$/);assert.equal(authBody.id,lease.p_user);assert.equal(released,0);
  delay=2700;
  const limited=await signup({'cf-connecting-ip':'::ffff:c000:0201','x-forwarded-for':'192.0.2.42'});
  assert.equal(lease.p_key,key);assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'2700');
  delay=0;duplicate=true;
  assert.equal((await signup({'x-forwarded-for':'192.0.2.22, 192.0.2.1'})).status,409);
  assert.equal(released,1);assert.equal(lease.p_key,key);
});
