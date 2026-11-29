import {register} from './register.ts';

Deno.serve(request=>register(request,Deno.env.get('SUPABASE_URL'),Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')));
