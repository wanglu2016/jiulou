// The Edge gateway verifies a project JWT. This endpoint can only provision a new resident account.
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey,authorization,content-type,x-client-info',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Cache-Control': 'no-store',
};
function reply(status: number, message: string) {
  return Response.json({message}, {status, headers:cors});
}
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, {headers:cors});
  if (request.method !== 'POST') return reply(405, '请使用 POST。');
  if (!request.headers.get('content-type')?.includes('application/json')) return reply(415, '请提交 JSON。');
  let input;
  try {
    const body = await request.text();
    if (body.length > 2048) return reply(413, '注册资料过长。');
    input = JSON.parse(body);
  } catch { return reply(400, '注册资料格式无效。'); }
  const handle = typeof input?.handle === 'string' ? input.handle.toLowerCase().trim() : '';
  const password = input?.password;
  const nickname = typeof input?.nickname === 'string' ? input.nickname.trim() : '';
  if (!/^[a-z0-9][a-z0-9_]{2,31}$/.test(handle)) return reply(400, '账号须为 3 至 32 位字母、数字或下划线，以字母或数字开头。');
  if (typeof password !== 'string' || password.length < 10 || new TextEncoder().encode(password).length > 72)
    return reply(400, '口令至少 10 个字符，最多 72 字节。');
  if (Array.from(nickname).length>40) return reply(400, '昵称最多 40 字。');
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply(503, '注册服务尚未就绪。');
  const response = await fetch(url+'/auth/v1/admin/users', {
    method:'POST', headers:{apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'},
    body:JSON.stringify({email:handle+'@residents.jiulou.invalid',password,email_confirm:true,
      user_metadata:{nickname:nickname || handle}})
  });
  if (response.ok) return reply(201, '账号已建立。');
  const info = await response.json().catch(()=>({}));
  if (['email_exists','user_already_exists'].includes(info.code) || response.status===422 && /already|registered/i.test(info.msg || info.message || ''))
    return reply(409,'该账号已被使用，请换一个或登录。');
  if (response.status===429) return reply(429,'注册请求较多，请稍后再试。');
  return reply(response.status>=500 ? 503 : 400, '注册未成功，请检查账号与口令后重试。');
});
