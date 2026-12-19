import {test} from 'node:test';
import assert from 'node:assert/strict';
import studio from '../index.mjs';
import manifest from '../package.json' with {type:'json'};

test('插件列表与额度卡使用同一枚内嵌图标', async () => {
  const hooks = await studio({}, {port:49152});
  const cfg = {};
  await hooks.config(cfg);
  assert.equal(manifest.magpie.name, 'Studio Lab');
  assert.equal(cfg.provider['studio-lab'].name, manifest.magpie.name);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(hooks.auth.icon, manifest.magpie.icon);
  assert.match(hooks.auth.icon, /^data:image\/svg\+xml;base64,/);
  assert.match(Buffer.from(hooks.auth.icon.split(',')[1], 'base64').toString(), /^<svg .*<path .*<\/svg>$/);
});

const flash = 'gemini-3.5-flash-lite';
const fixed = port => ({studioURL:'http://'+[127,0,0,1].join('.')+':'+port+'/v1',studioMode:'fixed'});
const auth = {type:'api', key:crypto.randomUUID(),metadata:fixed(49152)};
const entry = id => ({id, channels:['playground'], supported_generation_methods:['generateContent'],
  input_token_limit:100000, output_token_limit:8192, thinking_levels:['low','extra_high'],
  capabilities:{chat_model:true, function_declarations:true, media_resolution:true, thinking_level:true}});

async function fixture(fetch) {
  const hooks = await studio({}, {port:49152, transport:fetch});
  const cfg = {};
  await hooks.config(cfg);
  const models = await hooks.provider.models(cfg.provider['studio-lab'], {auth});
  return {hooks, cfg, models};
}

test('独立单入口、五并发，目录只收录可用的 Playground 对话模型', async () => {
  const {hooks,cfg,models} = await fixture(async (url, init) => {
    assert.equal(new URL(url).pathname,'/v1/models');
    assert.ok(init.headers.get('authorization') === `Bearer ${auth.key}`);
    assert.equal(init.redirect,'error');
    return Response.json({data:[entry(flash), entry('gemini-4-carbon-build'),
      {...entry('gemini-4-neon'),channels:[]}, {...entry('gemini-4-carbon'),channels:['build']},
      {...entry('gemini-4-hydrogen'),capabilities:{chat_model:true,image_route:true}}]});
  });
  assert.deepEqual(Object.keys(cfg.provider),['studio-lab']);
  assert.equal(hooks.auth.provider,hooks.provider.id);
  assert.equal(hooks.auth.single,true);
  assert.equal(hooks.auth.maxConcurrency,5);
  assert.deepEqual(Object.keys(models),[flash]);
  assert.equal(models[flash].capabilities.input.image,true);
  assert.equal(models[flash].capabilities.toolcall,true);
  assert.deepEqual(models[flash].limit,{context:100000,output:8192});
  assert.deepEqual(Object.keys(models[flash].variants),['low','xhigh']);
});

test('转写能力优先于聊天标记，旧目录中的转写请求不会发往聊天接口', async () => {
  const transcription = id => ({...entry(id),capabilities:{chat_model:true,transcription_output:true}});
  const data = [entry(flash),entry('chat-search'),entry('research-preview'),
    transcription('voice-a'),transcription('voice-a-search'),
    {...entry('chat-with-audio'),capabilities:{chat_model:true,transcription_output:false}}];
  let chats = 0;
  const h = await studio({}, {port:49152,transport:async url => {
    if (url.endsWith('/models')) return Response.json({data});
    chats++;
    return Response.json({choices:[{message:{content:''}}]});
  }});
  const client = await h.auth.loader(()=>auth);
  const send = model => client.fetch(client.baseURL+'/chat/completions',
    {method:'POST',body:JSON.stringify({model})});
  await assert.rejects(send('voice-a'),/不支持/);
  const models = await h.provider.models({}, {auth});
  assert.deepEqual(Object.keys(models),[flash,'chat-search','research-preview','chat-with-audio']);
  await assert.rejects(send('voice-a-search'),/不支持/);
  assert.equal(chats,0);
});

function withDirectory(transport) {
  return (url,init) => url.endsWith('/models') ? Response.json({data:[entry(flash)]}) : transport(url,init);
}

async function connect(transport) {
  const hooks = await studio({}, {port:49152, transport:withDirectory(transport)});
  await hooks.provider.models({}, {auth});
  const client = await hooks.auth.loader(async () => auth);
  const url = client.baseURL + '/chat/completions';
  const send = (data, options = {}) => client.fetch(url, {method:'POST',body:JSON.stringify(data),...options});
  return {client,send,url};
}

test('图文、工具调用和 JSON 约束保持原样，流式响应不缓冲', async () => {
  const body = {model:flash, stream:true, messages:[{role:'user',content:[
    {type:'text',text:'count'}, {type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}
  ]}],tools:[{type:'function',function:{name:'count',parameters:{type:'object'}}}],
  response_format:{type:'json_object'},reasoning_effort:'none'};
  let stream;
  const upstream = new Response(new ReadableStream({start(c){stream=c;}}),{headers:{'content-type':'text/event-stream'}});
  const {send,url} = await connect(async (target,init) => {
    assert.equal(target,url);
    assert.deepEqual(JSON.parse(init.body),body);
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.has('cookie'),false);
    assert.ok(init.headers.get('authorization') === `Bearer ${auth.key}`);
    return upstream;
  });
  const result = await send(body,{headers:{cookie:'discard'}});
  assert.equal(result.body,upstream.body);
  const reader = result.body.pipeThrough(new TextDecoderStream()).getReader();
  for (const part of ['data: {"choices":[{"delta":{"tool_calls":[]}}]}\n\n','data: [DONE]\n\n']) {
    stream.enqueue(new TextEncoder().encode(part));
    assert.equal((await reader.read()).value,part);
  }
  stream.close();
});

test('拒绝非目标地址、路径、模型、已取消请求；上游限流只发一次', async () => {
  let calls = 0;
  const {client,send,url} = await connect(async () => {
    calls++;
    return new Response(null,{status:429,headers:{'retry-after':'30'}});
  });
  const local = new URL(url).hostname;
  assert.equal(local,[127,0,0,1].join('.'));
  for (const target of [url.replace(local,'example.invalid'),url+'/admin',url+'?proxy=1']) {
    await assert.rejects(client.fetch(target,{method:'POST',body:JSON.stringify({model:flash})}));
  }
  await assert.rejects(send({model:'other'}));
  await assert.rejects(send({model:flash},{signal:AbortSignal.abort()}));
  assert.equal(calls,0);
  const r = await send({model:flash,messages:[]});
  assert.equal(r.status,429);
  assert.equal(r.headers.get('retry-after'),'30');
  assert.equal(calls,1);
});

test('状态卡只显示匿名计数；管理接口不可用时不猜余额', async () => {
  for (const allowed of [true,false]) {
    let reads = 0;
    const hooks = await studio({}, {port:49152,transport:async (url,init) => {
      reads++;
      assert.equal(new URL(url).pathname,'/api/status');
      assert.ok(!new Headers(init.headers).has('authorization'));
      assert.equal(init.redirect,'error');
      return allowed ? Response.json({ready:true,accounts:{total:5,ready:3,busy:1,cooldown:1,auth_required:0},
        extra:'do not display'}) : new Response(null,{status:401});
    }});
    const card = await hooks.auth.usage(async () => auth);
    assert.equal(reads,1);
    assert.equal(card.signIn,'kept');
    assert.equal(card.windows[0].display,allowed?'部分可用':'账号统计需管理认证');
    assert.equal(card.windows.find(w => w.name==='账号池')?.display,allowed?'共 5 · 空闲 3 · 忙碌 1':undefined);
    assert.equal(card.windows.at(-1).display,'5 个请求');
    assert.ok(!JSON.stringify(card).includes('do not display'));
    assert.ok(!('used' in card.windows[0]));
  }
});

test('回环模拟服务收到五个重叠请求，逐条响应且没有重发', async () => {
  const {createServer} = await import('node:http');
  const {once} = await import('node:events');
  const waiting = [];
  const server = createServer(async (req,res) => {
    if (req.headers.authorization !== `Bearer ${auth.key}`) return res.writeHead(401).end();
    if (req.url === '/v1/models') return res.end(JSON.stringify({data:[entry(flash)]}));
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    let json = '';
    for await (const chunk of req) json += chunk;
    const {messages} = JSON.parse(json);
    res.setHeader('content-type','application/json');
    waiting.push({res,content:messages[0].content});
    if (waiting.length === 5) {
      for (const item of waiting) item.res.end(JSON.stringify({choices:[{message:{content:item.content}}]}));
    }
  });
  server.listen(0,[127,0,0,1].join('.'));
  await once(server,'listening');
  try {
    const hooks = await studio({}, {port:server.address().port});
    const local = {...auth,metadata:fixed(server.address().port)};
    const models = await hooks.provider.models({}, {auth:local});
    const client = await hooks.auth.loader(async () => local);
    const input = ['one','two','three','four','five'];
    const signal = AbortSignal.timeout(5000);
    const output = await Promise.all(input.map(async content => {
      const r = await client.fetch(`${client.baseURL}/chat/completions`, {method:'POST', signal,
        body:JSON.stringify({model:models[flash].id,messages:[{role:'user',content}]})});
      return (await r.json()).choices[0].message.content;
    }));
    assert.deepEqual(output,input);
    assert.equal(waiting.length,5);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('未配置端口可加载但不会发请求或选择默认服务；错误端口拒绝', async () => {
  const hooks = await studio({});
  assert.equal(hooks.auth.provider,'studio-lab');
  assert.deepEqual(await hooks.provider.models({}),{});
  await assert.rejects(hooks.auth.loader(async () => auth),/端口/);
  await assert.rejects(hooks.provider.models({}, {auth}),/端口/);
  for (const port of [0,80,65536,'5000/path']) await assert.rejects(studio({}, {port}),/端口/);
});

test('目录取消、无认证及错误响应不会泄露上游内容', async () => {
  let calls = 0;
  const hooks = await studio({}, {port:49152,transport:async () => {
    calls++;
    return new Response('mock private text');
  }});
  await assert.rejects(hooks.provider.models({}, {auth,signal:AbortSignal.abort()}));
  await assert.rejects(hooks.provider.models({}, {auth:{...auth,key:''}}));
  assert.equal(calls,0);
  await assert.rejects(hooks.provider.models({}, {auth}),/^Error: 模型目录格式错误$/);
  assert.equal(calls,1);
});

test('非成功响应释放连接；取消状态读取时不访问服务', async () => {
  let calls = 0, cancelled = 0;
  const hooks = await studio({}, {port:49152, transport:async () => {
    calls++;
    return new Response(new ReadableStream({cancel(){cancelled++;}}), {status:503});
  }});
  await hooks.auth.usage(null,null,{signal:AbortSignal.abort()});
  assert.equal(calls,0);
  await hooks.auth.usage();
  await assert.rejects(hooks.provider.models({}, {auth}),/503/);
  assert.equal(cancelled,2);
});

test('目录读取被取消时保留取消结果，非布尔思考标志不声明档位', async () => {
  const ctrl = new AbortController();
  const hooks = await studio({}, {port:49152,transport:async () => {
    ctrl.abort();
    return new Response('');
  }});
  await assert.rejects(hooks.provider.models({}, {auth, signal:ctrl.signal}),{name:'AbortError'});
  const m = entry(flash);
  m.capabilities.thinking_level = 'false';
  const {models} = await fixture(async () => Response.json({data:[m]}));
  assert.deepEqual(models[flash].variants,{});
});

test('配置错误不回显输入值，声明并发可下调且不能超过已验证的 5', async () => {
  for (const option of [{maxConcurrency:0},{maxConcurrency:6},{maxConcurrency:1.5},
    {requestTimeoutMs:0},{requestTimeoutMs:600001},{diagnostics:'true'},
    {statusMode:'admin'},{address:'private-marker'},{transport:'private-marker'}]) {
    await assert.rejects(studio({},option), e => e.message.includes('配置') && !e.message.includes('private-marker'));
  }
  const hooks = await studio({}, {port:49152,maxConcurrency:2,requestTimeoutMs:5000});
  assert.equal(hooks.auth.maxConcurrency,2);
});

test('状态卡区分受保护、离线、未就绪、未知账号和认证失效，不暴露上游内容', async () => {
  const status = async reply => (await (await studio({}, {port:49152,transport:reply})).auth.usage()).windows;
  const protectedCard = await status(async () => new Response(null,{status:403}));
  assert.ok(!protectedCard.some(w => w.name==='账号池'));
  assert.match(protectedCard[0].display,/管理认证/);
  const unavailable = await status(async () => {throw Error('private-marker');});
  assert.match(unavailable[0].display,/连接/);
  assert.ok(!JSON.stringify(unavailable).includes('private-marker'));
  const counts = {total:5, ready:0, busy:0, cooldown:2, auth_required:2};
  const stopped = await status(async () => Response.json({ready:false,accounts:counts,active_requests:0}));
  assert.deepEqual(stopped.slice(1,4).map(w=>[w.name,w.display]),
    [['需登录','2 个账号'],['冷却中','2 个账号'],['其他状态','1 个账号']]);
  assert.match(stopped[0].display,/未就绪/);
  const bad = await status(async () => Response.json({ready:true,accounts:{...counts,ready:4}}));
  assert.equal(bad[0].display,'账号计数异常');
});

test('只查健康时不带认证，不推断账号额度；关闭后零查询', async () => {
  let calls = 0;
  const transport = async (url,init) => {
    calls++;
    assert.equal(new URL(url).pathname,'/health');
    assert.equal(init.credentials,'omit');
    assert.ok(!new Headers(init.headers).has('authorization'));
    return Response.json({status:'ok'});
  };
  const health = await studio({}, {port:49152,statusMode:'health',transport});
  const card = await health.auth.usage();
  assert.deepEqual(card.windows.map(w=>w.name),['服务','并发上限']);
  assert.match(card.windows[0].display,/进程在线/);
  const off = await studio({}, {port:49152,statusMode:'off',transport});
  await off.auth.usage();
  assert.equal(calls,1);
});

test('错误体、响应头和日志脱敏；保留限流状态与合法重试时间', async () => {
  const trace = [];
  const original = console.warn;
  console.warn = (...args) => trace.push(args);
  try {
    const hooks = await studio({}, {port:49152,diagnostics:true,transport:withDirectory(async () =>
      new Response('private-marker',{status:429,statusText:'private-marker',headers:{
        'retry-after':'10','set-cookie':'private-marker','x-id':'private-marker'}}))});
    const client = await hooks.auth.loader(async () => auth);
    const r = await client.fetch(client.baseURL+'/chat/completions', {method:'POST',
      body:JSON.stringify({model:flash,messages:[{role:'user',content:'private-marker'}]})});
    assert.equal(r.status,429);
    assert.equal(r.headers.get('retry-after'),'10');
    assert.equal(r.headers.get('set-cookie'),null);
    const payload = await r.json();
    assert.equal(payload.error.code,'rate_limit');
    assert.match(payload.error.message,/请求受限.*429/);
    assert.equal(trace.length,1);
    assert.match(JSON.stringify(trace),/429/);
    const shown = JSON.stringify([trace,[...r.headers],r.statusText,payload]);
    assert.ok(!shown.includes('private-marker') && !shown.includes(auth.key));
  } finally { console.warn = original; }
});

test('网络故障不透传原始异常，目录与对话均不重试', async () => {
  let calls = 0;
  const fail = async () => {calls++;throw new Error('private-marker');};
  const {send} = await connect(fail);
  const r = await send({model:flash});
  assert.equal(r.status,502);
  assert.equal((await r.json()).error.code,'backend_unreachable');
  await assert.rejects(fixture(fail),/^Error: 模型目录连接失败$/);
  assert.equal(calls,2);
});

test('请求超时和用户取消分开处理，不把用户取消变成可重试的 502', async () => {
  const hooks = await studio({}, {port:49152,requestTimeoutMs:1000,transport:withDirectory((_,init) =>
    new Promise((_,reject) => init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})))});
  const client = await hooks.auth.loader(async () => auth);
  const send = signal => client.fetch(client.baseURL+'/chat/completions', {
    method:'POST',body:JSON.stringify({model:flash}),signal});
  const ctrl = new AbortController();
  const aborted = send(ctrl.signal);
  setTimeout(()=>ctrl.abort(),20);
  await assert.rejects(aborted,{name:'AbortError'});
  const deadline = new AbortController();
  const guard = setTimeout(()=>deadline.abort(),3000);
  try { assert.equal((await send(deadline.signal)).status,504); } finally { clearTimeout(guard); }
});

test('请求准备和认证异常不回显敏感信息', async () => {
  const hooks = await studio({}, {port:49152, transport:async () => {throw Error('不可到达');}});
  const broken = async () => {throw new Error('private-marker');};
  const sanitized = err => !err.message.includes('private-marker');
  await assert.rejects(hooks.auth.loader(broken),sanitized);
  let n = 0;
  const client = await hooks.auth.loader(() => n++ === 0 ? auth : broken());
  const url = client.baseURL+'/chat/completions';
  await assert.rejects(client.fetch('private-marker'),sanitized);
  const badBody = new ReadableStream({start(c){c.error(new Error('private-marker'));}});
  await assert.rejects(client.fetch(url,{method:'POST',body:badBody,duplex:'half'}),sanitized);
  await assert.rejects(client.fetch(url,{method:'POST',body:JSON.stringify({model:flash})}),sanitized);
});

test('意外 HTML、非法重试头不回传，默认不输出日志', async () => {
  const original = console.warn;
  let calls = 0;
  console.warn = () => { calls++; };
  try {
    for (const status of [200,503]) {
      const {send} = await connect(async () => new Response('private-marker', {
        status,headers:{'content-type':'text/html','retry-after':'private-marker'}}));
      const r = await send({model:flash});
      assert.equal(r.status,status===200?502:503);
      assert.equal(r.headers.get('retry-after'),null);
      assert.ok(!(await r.text()).includes('private-marker'));
    }
    assert.equal(calls,0);
  } finally { console.warn = original; }
});

test('五个模型的用途标签不改变请求 ID', async () => {
  const ids = [flash,'gemini-3.8-flash','gemini-4-neon','gemini-4-carbon','gemini-4-hydrogen'];
  const {models,hooks} = await fixture(async () => Response.json({data:ids.map(entry)}));
  assert.deepEqual(Object.keys(models),ids);
  assert.doesNotMatch(hooks.auth.methods[0].label,/测试|原型/);
  for (const id of ids) {
    assert.equal(models[id].id,id);
    assert.equal(models[id].api.id,id);
    assert.doesNotMatch(models[id].name,/ · /);
    assert.ok(models[id].tag.length > 0 && models[id].tag.length <= 16);
  }
});

test('账号明细只显示白名单字段，区分零请求、取消和缺失，限制五个账号', async () => {
  const {accountView} = await import('../status.mjs');
  const at = Date.parse('2026-12-18T16:01:00Z')/1000;
  const row = {tier:'Free',state:'ready',active:0,today:[0,0,0,0,0],cooldown:{},label:'private-marker'};
  const sample = {at,accounts:{total:5},rows:[
    row, {...row,tier:'Plus',state:'busy',active:1,today:[12,8,1,3,1]},
    {...row,tier:'Ultra',state:'cooldown',cooldown:{global:at+61,model:at+185},today:[5,0,0,5,0]},
    {...row,tier:'private-marker',state:'auth_required',today:['private-marker',0,0,0,0]},
    {...row,tier:'Pro',cooldown:{model:at+61},today:[4,0,4,0,2]}]};
  const {windows,message} = accountView(sample);
  assert.equal(windows.length,5);
  assert.ok(windows.every(w=>Object.keys(w).length===2));
  assert.match(windows[0].display,/今日 0 次 · 成功 —/);
  assert.match(windows[1].name,/Plus · 忙碌 1 个请求/);
  assert.match(windows[1].display,/88.9% · 限流 1/);
  assert.match(windows[2].display,/成功 — · 全局冷却 2 分钟 · 模型冷却最早 4 分钟/);
  assert.match(windows[3].name,/套餐未知 · 需登录/);
  assert.match(windows[3].display,/统计不可用/);
  assert.match(windows[4].name,/Pro · 空闲/);
  assert.match(windows[4].display,/成功 0% · 限流 2 · 模型冷却最早 2 分钟/);
  assert.match(message,/12-19 00:01/);
  assert.match(message,/成功 8 · 失败 1 · 取消 3 · 限流 1/);
  assert.doesNotMatch(JSON.stringify({windows,message}),/private-marker/);
  for (const bad of [{at:-1},{accounts:{total:2}},{accounts:{total:6},rows:Array(6).fill(row)},
    {rows:Array(5).fill({...row,state:'private-marker'})},{rows:Array(5).fill({...row,active:true})}]) {
    assert.equal(accountView({...sample,...bad}),null);
  }
});

test('独立连接只查匿名汇总，不采信外部明细或开启管理器操作', async () => {
  const transport = async (url,init) => {
    assert.equal(new URL(url).pathname,'/api/status');
    assert.equal(init.credentials,'omit');
    return Response.json({ready:true,accounts:{total:1,ready:1,busy:0,cooldown:0,auth_required:0},
      at:10,rows:[{tier:'Ultra',state:'busy',active:1}]});
  };
  const {auth} = await studio({magpie:{cardActions:true}}, {port:49152,transport});
  const card = await auth.usage();
  assert.doesNotMatch(JSON.stringify(card),/Ultra|account-details/);
  await assert.rejects(auth.action(null,null,{id:'account-details'}),/不支持/);
});

test('管理器私有套接字校验端口，旧版保留汇总，新版读取匿名明细', async () => {
  const {createServer} = await import('node:net');
  const {once} = await import('node:events');
  const {mkdtempSync,mkdirSync,rmSync} = await import('node:fs');
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const home = mkdtempSync(join(tmpdir(),'sl-'));
  const folder = join(home,'.config/magpie-studio-lab');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const requests = [];
  const server = createServer(socket => socket.once('data', data => {
    requests.push(String(data));
    if (requests.length === 1) return socket.end('blocked');
    const info = {port:49152,ready:true,active_requests:2,note:'private-marker',
      accounts:{total:5,ready:3,busy:2,cooldown:0,auth_required:0}};
    if (String(data) === 'details') {
      info.at = 1750000000;
      info.rows = Array.from({length:5},(_,i)=>({tier:'Pro',active:Number(i<2),state:i<2?'busy':'ready',
        today:[2,1,1,0,1],cooldown:{},label:'private-marker'}));
    }
    socket.end(JSON.stringify(info));
  }));
  try {
    server.listen(join(folder,'control.sock'));
    await once(server,'listening');
    const code = `import studio from '${new URL('../index.mjs',import.meta.url).href}';
      for (const port of [49152,49153,49152]) {
        const hooks = await studio({magpie:{cardActions:true}}, {port,statusMode:'managed',transport:() => process.exit(2)});
        const card = await hooks.auth.usage();
        console.log(JSON.stringify(card));
        if (card.actions.length === 3) console.log(JSON.stringify(await hooks.auth.action(null,null,{id:'account-details'})));
      }`;
    const {stdout} = await promisify(execFile)(process.execPath,['--input-type=module','-e',code],
      {env:{...process.env,HOME:home},timeout:10000});
    assert.deepEqual(requests,['details','summary','details','details','details']);
    assert.doesNotMatch(stdout,/private-marker/);
    const [ok,bad,full,detail] = stdout.trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(ok.windows.slice(0,4).map(w=>w.display),['已就绪','共 5 · 空闲 3 · 忙碌 2','2 个请求','5 个请求']);
    assert.match(ok.windows[4].display,/管理器版本/);
    assert.equal(ok.actions.length,2);
    assert.equal(bad.windows[0].display,'管理器状态不可用');
    assert.equal(full.actions[2].id,'account-details');
    assert.match(full.windows.at(-1).name,/账号 5 · Pro · 空闲/);
    assert.match(detail.message,/成功 1 · 失败 1 · 取消 0 · 限流 1/);
    assert.ok(ok.windows.every(w=>!('used' in w)));
  } finally {
    server.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test('配置钩子保留用户已有的供应商及模型', async () => {
  const hooks = await studio({}, {port:49152});
  const custom = Object.freeze({name:'自定义',models:{demo:{}}});
  const cfg = {provider:{'studio-lab':custom}};
  await hooks.config(cfg);
  assert.equal(cfg.provider['studio-lab'],custom);
});

test('只有目录认证被拒才标记需要重新登录，不回显上游内容', async () => {
  for (const status of [401,403,429,502]) {
    const hooks = await studio({}, {port:49152,transport:async () => new Response('private-marker',{status})});
    await assert.rejects(hooks.provider.models({}, {auth}), error => {
      assert.equal(error.signIn,status === 401 ? 'expired' : undefined);
      assert.ok(error.message.includes(String(status)));
      assert.doesNotMatch(error.message,/private-marker/);
      return true;
    });
  }
});

test('刷新由宿主重读状态，不重复查询，不接受未知操作或关闭状态的调用', async () => {
  let calls = 0;
  const options = {port:49152,transport:async () => {
    calls++;
    return Response.json({ready:true,accounts:{total:5,ready:5,busy:0,cooldown:0,auth_required:0}});
  }};
  const input = {magpie:{cardActions:true}};
  const hooks = (await studio(input,options)).auth;
  const action = {id:'refresh-status'};
  assert.deepEqual((await hooks.usage()).actions,[{...action,label:'刷新状态'},{id:'check-connection',label:'测试连接'}]);
  assert.match((await hooks.action(null,null,action)).message,/检查/);
  await assert.rejects(hooks.action(null,null,{id:'other'}),/不支持/);
  await assert.rejects(hooks.action(null,null,{...action,signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(calls,1);
  for (const [host,opts] of [[{},options],[input,{}],[input,{...options,statusMode:'off'}]]) {
    const disabled = (await studio(host,opts)).auth;
    assert.equal((await disabled.usage()).actions,undefined);
    await assert.rejects(disabled.action(null,null,action),/不支持/);
  }
});

test('原生登录绑定地址和密钥，保留反代前缀，管理状态不携带模型密钥', async () => {
  const calls = [];
  const base = 'https://studio.example.invalid/team';
  const hooks = await studio({magpie:{cardActions:true}}, {transport:async (url,init) => {
    calls.push(url);
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    if (url.endsWith('/api/status')) {
      assert.equal(init.headers,undefined);
      return new Response(null,{status:401});
    }
    assert.ok(init.headers.get('authorization') === 'Bearer '+auth.key);
    return Response.json({data:[entry('future-2')]});
  }});
  const method = hooks.auth.methods[0];
  assert.deepEqual(method.prompts.map(p=>p.type),['text','password']);
  const login = await method.authorize({address:base+'/v1/',secret:auth.key});
  assert.equal(login.type,'success');
  assert.deepEqual(login.metadata,{studioURL:base+'/v1'});
  const account = {...auth,metadata:login.metadata};
  const result = await hooks.auth.action(()=>account,null,{id:'check-connection'});
  assert.match(result.message,/管理认证.*1 个对话模型/);
  assert.deepEqual(calls,[base+'/v1/models',base+'/api/status',base+'/v1/models']);
  const client = await hooks.auth.loader(()=>account);
  account.metadata = {studioURL:'https://other.example.invalid/v1'};
  await assert.rejects(client.fetch(client.baseURL+'/chat/completions',{
    method:'POST',body:JSON.stringify({model:'future-2'})}),/变更/);
  assert.equal(calls.length,3);
});

test('地址、认证失败时不回显秘密或转发到不安全地址', async () => {
  let calls = 0;
  const hooks = await studio({}, {transport:async () => {
    calls++;
    return new Response('private-marker',{status:401});
  }});
  const login = address => hooks.auth.methods[0].authorize({address,secret:auth.key});
  for (const address of ['http://studio.example.invalid','https://user:private-marker@example.invalid',
    'https://example.invalid/?private-marker','https://example.invalid/#private-marker',
    'https://example.invalid/a/../b','file:///tmp','https://example.invalid/%2f','//example.invalid']) {
    const result = await login(address);
    assert.equal(result.type,'failed');
    assert.match(result.error,/地址无效/);
    assert.ok(!JSON.stringify(result).includes(auth.key) && !result.error.includes('private-marker'));
  }
  assert.equal(calls,0);
  assert.match((await login('http://localhost:49152')).error,/401/);
  assert.equal(calls,1);
});

test('冷启动先读目录，新模型可发送，刷新后下架的模型停止转发', async () => {
  const account = {...auth,metadata:{studioURL:'https://service.example.invalid/v1'}};
  let data = [entry('future-2'),entry('constructor'),entry('bad/id'),entry('chat-build'),
    {...entry('image'),capabilities:{chat_model:true,image_route:true}}];
  let chats = 0;
  const h = await studio({}, {transport:async (url,init) => {
    if (url.endsWith('/models')) return Response.json({data});
    assert.equal(url,account.metadata.studioURL+'/chat/completions');
    assert.equal(init.redirect,'error');
    chats++;
    return Response.json({});
  }});
  const c = await h.auth.loader(()=>account);
  const send = model => c.fetch(c.baseURL+'/chat/completions',{method:'POST',body:JSON.stringify({model})});
  assert.equal((await send('future-2')).status,200);
  const models = await h.provider.models({}, {auth:account});
  assert.deepEqual(Object.keys(models),['future-2']);
  assert.equal(models['future-2'].name,'future-2');
  data = [];
  await h.provider.models({}, {auth:account});
  await assert.rejects(send('future-2'),/不支持/);
  assert.equal(chats,1);
});

test('空目录、服务未就绪和有效版本可分别识别', async () => {
  const h = await studio({magpie:{cardActions:true}}, {transport:async url =>
    Response.json(url.endsWith('/models') ? {data:[]} :
      {version:'v0.4.1',ready:false,accounts:{ready:0,busy:0,auth_required:0,cooldown:0,total:0}})});
  const a = {...auth, metadata:{studioURL:'https://studio.example.invalid/v1'}};
  const card = await h.auth.usage(()=>a);
  assert.equal(card.windows[1].display,'v0.4.1');
  assert.match((await h.auth.action(()=>a,null,{id:'check-connection'})).message,/未就绪.*0 个对话模型/);
});

test('等待目录或状态期间注销、换密钥、切换服务均中止后续发送', async () => {
  const login = {...auth,metadata:{studioURL:'https://first.example.invalid/v1'}};
  for (const next of [null,{...login,key:crypto.randomUUID()},
    {...auth,metadata:{studioURL:'https://second.example.invalid/v1'}}]) {
    for (const chat of [true,false]) {
      const calls = [];
      let current = login;
      const hooks = await studio({magpie:{cardActions:true}}, {transport:async url => {
        calls.push(new URL(url).pathname);
        current = next;
        return Response.json({data:[entry(flash)]});
      }});
      const getAuth = () => current;
      const client = await hooks.auth.loader(getAuth);
      const pending = chat ? client.fetch(client.baseURL+'/chat/completions',
        {method:'POST',body:JSON.stringify({model:flash})})
        : hooks.auth.action(getAuth,null,{id:'check-connection'});
      await assert.rejects(pending,/变更/);
      assert.deepEqual(calls,[chat?'/v1/models':'/api/status']);
    }
  }
});

const cooling = "All available accounts for model " + flash + " are cooling down, earliest available at " +
  "2026-12-18T23:59:05+08:00; Plan limit: You've reached your usage limit for this model (resets in 16 hours, 5 minutes). " +
  "Retry with an alternative Gemini model or upgrade your Google AI plan for higher limits. " +
  "To learn more go to https://example.invalid/private-marker. Please try again in 262s.";
const limitError = {type:'requests',code:'rate_limit_exceeded',message:cooling};
const limitHeaders = {'content-type':'application/json; charset=utf-8','retry-after':'262'};

test('仅当前模型套餐耗尽时发出 Magpie 单模型冷却提示，保留等待时间且不回显原文', async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({error:limitError}));
  const {send} = await connect(async () => new Response(new ReadableStream({start(c) {
    c.enqueue(bytes.slice(0,34)); c.enqueue(bytes.slice(34)); c.close();
  }}), {status:429,headers:limitHeaders}));
  const r = await send({model:flash});
  assert.equal(r.status,429);
  assert.equal(r.headers.get('retry-after'),'262');
  const {error} = await r.json();
  assert.equal(error.code,'rate_limit');
  assert.match(error.message,/All credentials for the requested model are cooling down/);
  assert.doesNotMatch(JSON.stringify(error),/private-marker|gemini|2026/);
});

test('全局、范围不明、型号不符和无效错误保留通用冷却', async () => {
  for (const change of [
    {message:cooling.replace('for this model','for this account')},
    ...[' family', ' and all other models', ', across all models'].map(suffix =>
      ({message:cooling.replace('for this model','for this model'+suffix)})),
    {message:cooling.replace('(resets in 16 hours, 5 minutes)', '(all models)')},
    {message:cooling.replace('Retry with an alternative Gemini model','All models unavailable')},
    {message:cooling.replace(flash,flash+'-search')},
    {message:cooling.replace('Plan limit','Daily limit')},
    {message:cooling.replace('2026-12-18','invalid')},
    {message:'Global limit. '+cooling}, {type:'server_error'}, {code:'other'},
    {message:cooling+' All models unavailable.'}, {extra:'x'.repeat(9000)}, {message:null}
  ]) {
    const {send} = await connect(async () => Response.json({error:{...limitError,...change}},
      {status:429,headers:limitHeaders}));
    const r = await send({model:flash});
    assert.equal(r.headers.get('retry-after'),'262');
    assert.equal((await r.json()).error.message,'Studio Lab · 请求受限，请稍后再试（429）');
  }
});

test('截断的 JSON 和读取失败的 429 都保留原状态及重试时间', async () => {
  for (const body of ['{"error":', new ReadableStream({start(c){c.error(new Error('private-marker'));}})]) {
    const {send} = await connect(async () => new Response(body,{status:429,headers:limitHeaders}));
    const r = await send({model:flash});
    assert.equal(r.status,429);
    assert.equal(r.headers.get('retry-after'),'262');
    assert.equal((await r.json()).error.message,'Studio Lab · 请求受限，请稍后再试（429）');
  }
});

test('限流响应正文停滞时降级，用户取消时中断', async () => {
  for (const abort of [false,true]) {
    const controller = new AbortController();
    let cancelled = false;
    const {send} = await connect(async () => {
      if (abort) setTimeout(() => controller.abort(),20);
      return new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:429,headers:limitHeaders});
    });
    const pending = send({model:flash},{signal:controller.signal});
    if (abort) await assert.rejects(pending,{name:'AbortError'});
    else assert.equal((await (await pending).json()).error.message,'Studio Lab · 请求受限，请稍后再试（429）');
    assert.ok(cancelled);
  }
});

test('仅研究 Max 和搜索版有 600 秒总时限，响应头和心跳不会解除限制', async () => {
  const {createServer} = await import('node:http');
  const {once} = await import('node:events');
  const max = 'deep-research-max-preview-04-2026';
  const other = 'deep-research-preview-04-2026';
  const targets = [max,max+'-search'];
  const controls = [other,other+'-search',max+'-next',flash];
  const server = createServer(async (req,res) => {
    if (req.url === '/v1/models') return res.end(JSON.stringify({data:[...targets,...controls].map(entry)}));
    let body = '';
    for await (const part of req) body += part;
    const {stream,model} = JSON.parse(body);
    if (!targets.includes(model)) return res.writeHead(200,{'content-type':'application/json'}).end('{}');
    res.writeHead(200,{'content-type':stream ? 'text/event-stream' : 'application/json'});
    res.write(stream ? ': ping\n\n' : '\n');
  });
  server.listen(0,[127,0,0,1].join('.'));
  await once(server,'listening');
  const original = AbortSignal.timeout;
  try {
    const hooks = await studio({}, {port:server.address().port,requestTimeoutMs:1000});
    const local = {...auth,metadata:fixed(server.address().port)};
    await hooks.provider.models({}, {auth:local});
    const client = await hooks.auth.loader(async () => local);
    const deadlines = [];
    AbortSignal.timeout = ms => {
      if (ms !== 600_000) return original.call(AbortSignal,ms);
      const timer = new AbortController();
      deadlines.push(timer);
      return timer.signal;
    };
    const guard = AbortSignal.timeout(4000);
    const send = (model,stream) => client.fetch(client.baseURL+'/chat/completions', {
      method:'POST',signal:guard,body:JSON.stringify({model,stream})});
    for (const model of controls) assert.deepEqual(await (await send(model,false)).json(),{});
    assert.equal(deadlines.length,0);
    for (const [i,model] of targets.entries()) {
      const response = await send(model,i===1);
      assert.equal(deadlines.length,i+1);
      const reader = response.body.getReader();
      assert.equal((await reader.read()).done,false);
      const pending = reader.read();
      deadlines[i].abort(new DOMException('deadline','TimeoutError'));
      await assert.rejects(pending);
      assert.equal(guard.aborted,false);
    }
  } finally {
    AbortSignal.timeout = original;
    server.close();
    server.closeAllConnections();
  }
});

test('研究 Max 慢响应头超时返回 504，客户端提前取消仍抛出取消异常', async () => {
  const model = 'deep-research-max-preview-04-2026';
  const start = [];
  const hooks = await studio({}, {port:49152,transport:(url,init) => {
    if (url.endsWith('/models')) return Response.json({data:[entry(model)]});
    return new Promise((_,reject) => {
      init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
      start.shift()();
    });
  }});
  await hooks.provider.models({}, {auth});
  const client = await hooks.auth.loader(async () => auth);
  const original = AbortSignal.timeout;
  try {
    for (const cancelled of [false,true]) {
      const deadline = new AbortController();
      const caller = new AbortController();
      AbortSignal.timeout = ms => ms === 600_000 ? deadline.signal : original.call(AbortSignal,ms);
      const started = new Promise(resolve=>start.push(resolve));
      const pending = client.fetch(client.baseURL+'/chat/completions', {
        method:'POST',signal:caller.signal,body:JSON.stringify({model})});
      await started;
      if (cancelled) {
        caller.abort();
        await assert.rejects(pending,{name:'AbortError'});
      } else {
        deadline.abort();
        assert.equal((await pending).status,504);
      }
    }
  } finally { AbortSignal.timeout = original; }
});

test('固定端口登录绑定地址，切换端口、模式或未绑定时拒绝使用旧密钥',async () => {
  const attempts=[];
  const transport=async url=>{
    attempts.push(url);
    return Response.json({data:[entry(flash)]});
  };
  const original=await studio({}, {port:49152,transport});
  const method=original.auth.methods[0];
  assert.deepEqual(method.prompts.map(p=>p.type),['password']);
  const result=await method.authorize({secret:auth.key});
  assert.equal(result.type,'success');
  assert.deepEqual(result.metadata,fixed(49152));
  const bound={...result,type:'api'};
  assert.equal((await original.auth.loader(()=>bound)).baseURL,fixed(49152).studioURL);
  for (const [port,login] of [[49153,bound],[undefined,bound],[49152,{type:'api',key:auth.key}],
    [49152,{...bound,metadata:{studioURL:fixed(49152).studioURL}}]]) {
    const h=await studio({magpie:{cardActions:true}},{port,transport});
    await assert.rejects(h.auth.loader(()=>login),/重新连接/);
    await assert.rejects(h.provider.models({}, {auth:login}),/重新连接/);
    await assert.rejects(h.auth.action(()=>login,null,{id:'check-connection'}),/重新连接/);
  }
  assert.deepEqual(attempts,[fixed(49152).studioURL+'/models']);
});
