import {isIP} from 'node:net';

const cors={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info,accept-language',
  'Access-Control-Allow-Methods':'POST,OPTIONS',
  'Access-Control-Expose-Headers':'Retry-After',
  'Cache-Control':'no-store'
};

function address(headers: Headers) {
  const ip=(headers.get('cf-connecting-ip') || headers.get('x-forwarded-for')?.split(',').at(-1) || '').trim();
  if (isIP(ip)===4) return ip;
  if (isIP(ip)!==6) return null;
  const canonical=new URL('http://['+ip+']/').hostname.slice(1,-1);
  const mapped=/^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const hi=parseInt(mapped[1],16),lo=parseInt(mapped[2],16);
  return [hi>>8,hi&255,lo>>8,lo&255].join('.');
}
async function networkKey(ip: string, secret: string) {
  const bytes=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',bytes.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',key,bytes.encode('jiulou/signup/v1/'+ip));
  return Array.from(new Uint8Array(signature),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function register(request: Request,url?: string,key?: string,send: typeof fetch=fetch) {
  const en=/^en\b/i.test(request.headers.get('accept-language') || '');
  const reply=(status:number,zh:string,english:string,retry?:number)=>Response.json({message:en?english:zh},
    {status,headers:{...cors,...(retry?{'Retry-After':String(retry)}:{})}});
  const busy=()=>reply(503,'注册服务暂时不可用，请稍后重试。','Registration is temporarily unavailable. Please try again shortly.');
  if (request.method==='OPTIONS') return new Response(null,{headers:cors});
  if (request.method!=='POST') return reply(405,'请使用 POST。','Use POST.');
  if (!request.headers.get('content-type')?.includes('application/json')) return reply(415,'请提交 JSON。','Send JSON.');
  let input;
  try {
    const body=await request.text();
    if(body.length>2048) return reply(413,'注册资料过长。','Registration data is too long.');
    input=JSON.parse(body);
  } catch {return reply(400,'注册资料格式无效。','Invalid registration data.');}
  const handle=typeof input?.handle==='string'?input.handle.toLowerCase().trim():'';
  const password=input?.password;
  const nickname=typeof input?.nickname==='string'?input.nickname.trim():'';
  if (!/^[a-z0-9][a-z0-9_]{2,31}$/.test(handle))
    return reply(400,'账号须为 3 至 32 位字母、数字或下划线，以字母或数字开头。','Use 3–32 ASCII letters, digits or underscores, starting with a letter or digit.');
  if(typeof password!=='string'||password.length<10||new TextEncoder().encode(password).length>72)
    return reply(400,'口令至少 10 个字符，最多 72 字节。','Use at least 10 characters and at most 72 UTF-8 bytes for your password.');
  if(Array.from(nickname).length>40) return reply(400,'昵称最多 40 字。','Use up to 40 characters for your nickname.');
  const ip=address(request.headers);
  if(!url||!key||!ip) return busy();
  try {
    const params={p_key:await networkKey(ip,key),p_user:crypto.randomUUID()};
    const post=(path:string,body:unknown)=>send(url+path,{method:'POST',
      headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const reservation=await post('/rest/v1/rpc/jl_reserve_signup',params);
    if(!reservation.ok) return busy();
    const wait=await reservation.json();
    if(!Number.isInteger(wait)||wait<0) return busy();
    if(wait>0) return reply(429,'此网络地址每小时可注册一个账号，请稍后再试。','One new account per network address per hour. Please try again later.',wait);
    const result=await post('/auth/v1/admin/users',{id:params.p_user,email:handle+'@residents.jiulou.invalid',password,
      email_confirm:true,user_metadata:{nickname:nickname||handle}});
    if(result.ok) return reply(201,'账号已建立。','Account created.');
    // The release only matches a pending UUID. A committed account keeps its quota.
    await post('/rest/v1/rpc/jl_release_signup',params).catch(()=>{});
    const info=await result.json().catch(()=>({}));
    if(['email_exists','user_already_exists'].includes(info.code)||result.status===422 && /already|registered/i.test(info.msg||info.message||''))
      return reply(409,'该账号已被使用，请换一个或登录。','Handle taken. Choose another or sign in.');
    if(result.status===429) return reply(429,'注册请求较多，请稍后再试。','Please try again later.');
    return result.status>=500?busy():reply(400,'注册未成功，请检查账号与口令后重试。','Check your handle and password and try again.');
  } catch {return busy();}
}
