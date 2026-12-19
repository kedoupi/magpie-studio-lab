// Optional integration check with a trusted local copy of Magpie's host.js.
// Run with Node, passing the host file path and optionally an unpacked plugin.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';

if (!process.argv[2]) throw new Error('Pass a trusted Magpie host.js path');
const host = resolve(process.argv[2]);
const target = resolve(process.argv[3] || '.');
const home = await mkdtemp(join(tmpdir(),'studio-lab-test-'));
const key = crypto.randomUUID();
const provider = 'studio-lab';
const server = createServer((req,res) => {
  const send = data => res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
  if (req.method !== 'GET') return res.writeHead(405).end();
  if (req.url === '/v1/models' && req.headers.authorization === 'Bearer '+key) {
    return send({data:[{id:'fixture',channels:['playground'],capabilities:{chat_model:true},
      input_token_limit:2048,output_token_limit:512,supported_generation_methods:['generateContent']}]});
  }
  if (req.headers.authorization || req.headers.cookie) return res.writeHead(403).end();
  if (req.url === '/api/status') return send({ready:true,accounts:{total:1,ready:1,busy:0,cooldown:0,auth_required:0}});
  if (req.url === '/api/accounts') return send({accounts:[{id:'test-id',label:'hidden-label',state:'ready',active_requests:0,benefit_tier:'Free'}]});
  if (req.url === '/api/cooldowns') return send({cooldowns:[]});
  if (req.url.startsWith('/api/usage?')) {
    const q = new URLSearchParams(req.url.split('?')[1]);
    return send({from:q.get('from'),to:q.get('to'),groups:{account:[]},totals:{requests:0}});
  }
  return res.writeHead(404).end();
});
let child;
try {
  server.listen(0,[127,0,0,1].join('.'));
  await once(server,'listening');
  child = spawn('bun',['--no-install',host],{
    cwd:home,env:{PATH:process.env.PATH,HOME:home,DO_NOT_TRACK:'1'},stdio:['pipe','pipe','ignore'],timeout:15000
  });
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let sequence = 0;
  async function call(method,params) {
    const id=++sequence;
    child.stdin.write(JSON.stringify({id,method,params})+'\n');
    for (;;) {
      const {value,done} = await lines.next();
      if (done) throw new Error('Host closed at '+method);
      const reply=JSON.parse(value);
      if (reply.id!==id) continue;
      if (reply.error) throw new Error('Host rejected '+method);
      return reply.result;
    }
  }
  const init = await call('init',{authPath:join(home,'plugin-auth.json'),directory:home,
    plugins:[{spec:'studio-lab',target,options:{statusMode:'details'}}]});
  assert.ok(init.plugins.length===1 && !init.plugins[0].error);
  const address='http://'+[127,0,0,1].join('.')+':'+server.address().port;
  const login = await call('apiKey',{provider,method:0,inputs:{address,secret:key}});
  assert.equal(login.ok,true);
  const providers = await call('providers',{});
  assert.ok(JSON.stringify(providers).includes('"fixture"'));
  const card = await call('usage',{provider});
  assert.ok(card.actions.some(a=>a.id==='account-details'));
  assert.ok(card.windows.some(w=>w.display.includes('今日 0 次')));
  const detail = await call('action',{provider,id:'account-details'});
  assert.match(detail.message,/成功 0/);
  const check = await call('action',{provider,id:'check-connection'});
  assert.match(check.message,/1 个对话模型/);
  const output=JSON.stringify([card,detail,check]);
  assert.ok(!output.includes(key) && !output.includes('hidden-label'));
  console.log('Magpie host: loaded, signed in, discovered models, read usage, details and connection check');
} finally {
  if (child && child.exitCode===null && child.signalCode===null) {
    const closed=once(child,'close');
    child.stdin.end();
    await closed;
  }
  server.close();
  server.closeAllConnections();
  await rm(home,{recursive:true,force:true});
}
