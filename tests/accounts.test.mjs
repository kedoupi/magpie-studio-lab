import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import studio from '../index.mjs';

const input = {magpie:{cardActions:true}};
const base = 'https://studio.example.invalid/team/v1';
const account = {type:'api',key:crypto.randomUUID(),metadata:{studioURL:base}};
const getAuth = () => account;
const marker = 'hidden-fixture';
const status = {ready:true,active_requests:0,accounts:{total:2,ready:2,busy:0,cooldown:0,auth_required:0}};
const accounts = [
  {id:'a',label:marker,active_requests:1,state:'busy',benefit_tier:'Ultra'},
  {id:'b',label:'other',active_requests:0,state:'ready',benefit_tier:marker}
];
function fixture(url) {
  const {pathname,searchParams:q} = new URL(url);
  switch (pathname.split('/').at(-1)) {
    case 'status': return {...status,rows:[{label:marker}]};
    case 'accounts': return {accounts};
    case 'cooldowns': return {cooldowns:[180,60].map(seconds=>({
      account_id:'a',channel:'playground',scope:marker,until:new Date(Date.now()+seconds*1000).toISOString()
    }))};
    case 'usage': return {from:q.get('from'),to:q.get('to'),totals:{requests:5},groups:{
      account:[{key:marker,requests:5,succeeded:3,failed:1,canceled:1,rate_limited:1}]
    }};
    default: throw new Error('unexpected route');
  }
}
function privateOnly(data) {
  const output = JSON.stringify(data);
  for (const value of [account.key,marker,'aistudio_admin',base]) assert.equal(output.includes(value),false);
}

test('direct details through a real loopback HTTP fixture, including a reverse proxy prefix',async () => {
  const requests = [];
  const server = createServer((req,res) => {
    const url = new URL(req.url,base);
    requests.push({url,credentials:Boolean(req.headers.authorization || req.headers.cookie),method:req.method});
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(fixture(url)));
  });
  server.listen(0,[127,0,0,1].join('.'));
  await once(server,'listening');
  try {
    const local = {...account,metadata:{studioURL:'http://'+[127,0,0,1].join('.')+':'+server.address().port+'/team/v1'}};
    const {auth} = await studio(input,{statusMode:'details'});
    const result = await auth.usage(()=>local);
    assert.equal(result.actions.at(-1).id,'account-details');
    assert.equal(result.windows[1].display,'共 2 · 空闲 1 · 忙碌 1');
    assert.equal(result.windows.find(w=>w.name==='处理中').display,'1 个请求');
    assert.match(result.windows.at(-2).name,/Ultra · 忙碌/);
    assert.match(result.windows.at(-2).display,/今日 5 次 · 成功 75% · 限流 1 · 模型冷却最早 [12] 分钟/);
    assert.match(result.windows.at(-1).display,/今日 0 次/);
    const action = await auth.action(()=>local,null,{id:'account-details'});
    assert.match(action.message,/成功 3 · 失败 1 · 取消 1 · 限流 1/);
    privateOnly([action,result]);
    assert.equal(requests.length,8);
    for (const {url,credentials,method} of requests) {
      assert.equal(method,'GET');
      assert.equal(credentials,false);
      assert.match(url.pathname,/^\/team\/api\/(status|accounts|usage|cooldowns)$/);
      if (url.pathname.endsWith('usage')) {
        const q = url.searchParams;
        assert.equal(q.get('tz'),'Asia/Shanghai');
        assert.equal(q.get('bucket'),'86400');
        assert.match(q.get('from'),/T16:00:00.000Z$/);
      }
    }
  } finally { server.close(); server.closeAllConnections(); }
});

test('duplicate labels, incomplete totals and missing fields do not invent metrics',async () => {
  for (const failure of ['duplicate','unmatched','truncated','mismatch','bad-json','too-large','missing-cooldown','mismatched-id']) {
    const {auth} = await studio(input,{statusMode:'details',transport:async url => {
      const data = fixture(url);
      if (data.accounts && Array.isArray(data.accounts)) {
        if (failure==='duplicate') data.accounts=accounts.map(a=>({...a,label:marker}));
        if (failure==='mismatched-id') data.accounts=[accounts[0],accounts[0]];
      }
      if (data.groups) {
        if (failure==='unmatched') data.groups.account[0].key='former-name';
        if (failure==='truncated') data.totals.requests++;
        if (failure==='mismatch') data.from=data.to;
        if (failure==='bad-json') return new Response(marker);
        if (failure==='too-large') data.extra='x'.repeat(1024*1024);
      }
      if (data.cooldowns && failure==='missing-cooldown') return new Response(null,{status:503});
      return Response.json(data);
    }});
    const card = await auth.usage(getAuth);
    privateOnly(card);
    if (failure==='mismatched-id') {
      assert.equal(card.actions.length,2);
      assert.match(card.windows.at(-1).display,/暂不可用/);
    } else if (failure==='missing-cooldown') {
      assert.match(card.windows.at(-2).display,/成功 75%.*冷却时间未知/);
    } else {
      assert.match(card.windows.at(-2).display,/统计不可用.*模型冷却/);
    }
  }
});

test('large pools keep summary, protected status never prevents model access',async () => {
  for (const large of [true,false]) {
    const calls=[];
    const {auth,provider} = await studio(input,{statusMode:'details',transport:async (url,init)=>{
      calls.push(url);
      if (url.endsWith('/models')) return Response.json({data:[]});
      assert.ok(!init.headers.get('authorization'));
      return large ? Response.json({...status,accounts:{...status.accounts,total:6}}) : new Response(null,{status:403});
    }});
    const card=await auth.usage(getAuth);
    assert.match(JSON.stringify(card),large ? /超过 5/ : /需管理认证/);
    assert.equal(card.actions.length,2);
    await provider.models({}, {auth:account});
    assert.deepEqual(calls,[base.slice(0,-3)+'/api/status',base+'/models']);
  }
});

test('slow authenticated reads leave time to log out without losing daily usage',async () => {
  // Drive the real abort signals with a virtual clock so the test has no scheduling jitter.
  const originalTimeout=AbortSignal.timeout;
  const timers=[];
  let now=0;
  AbortSignal.timeout=ms=>{
    const controller=new AbortController();
    timers.push({at:now+ms,controller});
    return controller.signal;
  };
  const advance=ms=>{
    now+=ms;
    for (const {at,controller} of timers) {
      if (at<=now && !controller.signal.aborted) controller.abort(new DOMException('deadline','TimeoutError'));
    }
  };
  const session=crypto.randomUUID();
  Object.assign(process.env,{STUDIO_LAB_ADMIN_URL:base,STUDIO_LAB_ADMIN_USER:marker,STUDIO_LAB_ADMIN_PASSWORD:crypto.randomUUID()});
  try {
    for (const action of [false,true]) {
      timers.length=0;
      now=0;
      let loggedOut=false, cooldownExpired=false;
      const transport=async (url,{signal})=>{
        const route=new URL(url).pathname.split('/').at(-1);
        if (route==='cooldowns') {
          // The parallel usage read finishes first. Stall until the earliest applicable deadline.
          await new Promise(resolve=>setImmediate(resolve));
          while (!signal.aborted && now<5000) advance(25);
          cooldownExpired=signal.aborted;
          signal.throwIfAborted();
        }
        advance({login:1100,status:1350,accounts:875,usage:50,logout:900}[route]);
        signal.throwIfAborted();
        if (route==='login') return new Response(null,{headers:{'set-cookie':'aistudio_admin='+session+'; HttpOnly'}});
        if (route==='logout') {
          loggedOut=true;
          return new Response(null,{status:204});
        }
        return Response.json(fixture(url));
      };
      const {auth}=await studio(input,{statusMode:'authenticated',transport});
      const output=action ? await auth.action(getAuth,null,{id:'account-details'}) : await auth.usage(getAuth);
      assert.ok(cooldownExpired && loggedOut);
      assert.ok(now<5000,'logout must finish before the card deadline');
      if (action) assert.match(output.message,/成功 3 · 失败 1 · 取消 1 · 限流 1/);
      else assert.match(output.windows.at(-2).display,/今日 5 次.*冷却时间未知/);
      privateOnly(output);
    }
  } finally {
    AbortSignal.timeout=originalTimeout;
    for (const key of ['URL','USER','PASSWORD']) delete process.env['STUDIO_LAB_ADMIN_'+key];
  }
});

// Use synthetic environment values in this test process only.
test('explicit authentication pins HTTPS, isolates secrets and always attempts logout',async () => {
  const password=crypto.randomUUID(), session=crypto.randomUUID();
  Object.assign(process.env,{STUDIO_LAB_ADMIN_URL:base,STUDIO_LAB_ADMIN_USER:marker,STUDIO_LAB_ADMIN_PASSWORD:password});
  try {
    const cases=['wrong-prefix','http','ok','aborted','server-error','denied','backoff'];
    for (const scenario of cases) {
      const controller=new AbortController();
      const calls=[];
      const transport=async (url,init) => {
        const path=new URL(url).pathname;
        calls.push({path,init});
        if (path.endsWith('/login')) {
          if (scenario==='denied') return new Response(marker,{status:401});
          const cookie=session;
          return new Response(null,{headers:{'set-cookie':'aistudio_admin='+cookie+'; HttpOnly; Path=/api'}});
        }
        if (path.endsWith('/logout')) return new Response(null,{status:204});
        if (scenario==='aborted') controller.abort();
        if (scenario==='server-error') return new Response(marker,{status:502});
        return Response.json(fixture(url));
      };
      const {auth}=await studio(input,{statusMode:'authenticated',transport});
      let url=base;
      if (scenario==='wrong-prefix') url=base.replace('team','other');
      if (scenario==='http') process.env.STUDIO_LAB_ADMIN_URL=url='http://localhost:49152/v1';
      else process.env.STUDIO_LAB_ADMIN_URL=base;
      const card=await auth.usage(()=>({...account,metadata:{studioURL:url}}),null,{signal:controller.signal});
      privateOnly(card);
      assert.ok(!JSON.stringify(card).includes(password) && !JSON.stringify(card).includes(session));
      if (['wrong-prefix','http'].includes(scenario)) {
        assert.equal(calls.length,0);
        assert.match(card.windows[0].display,/HTTPS/);
        continue;
      }
      if (scenario==='backoff') {
        // The rejected login above activated local failure backoff.
        assert.equal(calls.length,0);
        assert.match(card.windows[0].display,/稍后再试/);
        continue;
      }
      assert.equal(calls[0].path,'/team/api/auth/login');
      const login = JSON.parse(calls[0].init.body);
      assert.ok(login.password===password && login.username===marker && login.remember===false);
      assert.ok(!calls[0].init.headers.get('cookie'));
      if (scenario==='denied') {
        assert.equal(calls.length,1);
        assert.match(card.windows[0].display,/管理登录失败/);
        continue;
      }
      if (scenario==='ok') assert.equal(card.actions.at(-1).id,'account-details');
      if (scenario==='aborted') assert.equal(card.windows[0].display,'已取消');
      if (scenario==='server-error') assert.match(card.windows[0].display,/暂不可用/);
      assert.equal(calls.at(-1).path,'/team/api/auth/logout');
      assert.equal(calls.at(-1).init.signal.aborted,false);
      for (const {path,init} of calls) {
        assert.equal(init.redirect,'error');
        assert.equal(init.credentials,'omit');
        assert.ok(!init.headers.get('authorization'));
        if (!path.endsWith('/login')) assert.ok(init.headers.get('cookie')==='aistudio_admin='+session);
        assert.equal(init.method,path.includes('/auth/')?'POST':'GET');
      }
    }
  } finally {
    for (const key of ['URL','USER','PASSWORD']) delete process.env['STUDIO_LAB_ADMIN_'+key];
  }
});

test('slow cooldown endpoint loses only cooldown data',async () => {
  const keepAlive=setTimeout(()=>{},2500);
  try {
    const {auth}=await studio(input,{statusMode:'details',transport:async (url,{signal})=>{
      if (url.endsWith('/cooldowns')) {
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
      }
      return Response.json(fixture(url));
    }});
    const card=await auth.usage(getAuth);
    assert.match(card.windows.at(-2).display,/今日 5 次.*冷却时间未知/);
    assert.equal(card.actions.at(-1).id,'account-details');
  } finally { clearTimeout(keepAlive); }
});
