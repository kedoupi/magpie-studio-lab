import manifest from './package.json' with {type:'json'};
import {forward} from './upstream.mjs';
import {accountView,loopback,loadDetails,readStatus,supportsDetails} from './status.mjs';

// Magpie 0.1.6658 provider hooks. No lifecycle or Google account access.
const id = 'studio-lab';
const npm = '@ai-sdk/openai-compatible';
const labels = new Map([
  ['gemini-3.5-flash-lite', {name:'Flash Lite 3.5', tag:'快速问答'}],
  ['gemini-3.8-flash', {name:'Flash 3.8', tag:'通用对话'}],
  ['gemini-4-hydrogen', {name:'Hydrogen 4', tag:'结构化输出'}],
  ['gemini-4-neon', {name:'Neon 4', tag:'视觉与写作'}],
  ['gemini-4-carbon', {name:'Carbon 4', tag:'深度推理'}]
]);

function catalog(data, baseURL) {
  if (!Array.isArray(data)) throw new Error('模型目录格式错误');
  const models = {};
  for (const m of data) {
    const c = m?.capabilities;
    if (typeof m?.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(m.id) ||
        Object.hasOwn(Object.prototype,m.id) || /-build$/i.test(m.id) || c?.chat_model !== true ||
        c.image_route || c.assistant_route || c.transcription_output ||
        !Array.isArray(m.channels) || !m.channels.includes('playground') ||
        !Array.isArray(m.supported_generation_methods) || !m.supported_generation_methods.includes('generateContent')) continue;
    const context = m.input_token_limit;
    const output = m.output_token_limit;
    if (![context,output].every(n => Number.isSafeInteger(n) && n > 0)) continue;
    const image = c.media_resolution === true;
    const variants = {};
    if (c.thinking_level === true && Array.isArray(m.thinking_levels)) {
      for (const raw of m.thinking_levels) {
        const level = raw === 'extra_high' ? 'xhigh' : raw;
        if (['minimal','low','medium','high','xhigh'].includes(level)) variants[level] = {};
      }
    }
    models[m.id] = {
      id:m.id, name:m.id, ...labels.get(m.id), providerID:id, api:{id:m.id, npm, url:baseURL},
      limit:{context, output:Math.min(context,output)}, variants, status:'active',
      capabilities:{temperature:true, reasoning:c.thinking === true || c.thinking_level === true,
        toolcall:c.function_declarations === true, attachment:image, input:{text:true,image}, output:{text:true}},
      headers:{}, options:{}
    };
  }
  return models;
}

async function readAuth(getAuth) {
  try { return await getAuth(); }
  catch { throw new Error('无法取得本机服务认证'); }
}

function headers(auth) {
  if (auth?.type !== 'api' || typeof auth.key !== 'string' || !/^[!-~]+$/.test(auth.key)) {
    throw new Error('需要服务的 API 认证');
  }
  return new Headers({authorization:`Bearer ${auth.key}`});
}

function normalize(value) {
  try {
    if (typeof value !== 'string' || value.length > 2048 ||
        !/^https?:\/\/[^/?#]+(?:\/[a-zA-Z0-9._~-]+)*\/?$/i.test(value) ||
        /[\s\\@%]|\/\.{1,2}(?:\/|$)/.test(value)) throw new Error();
    const url = new URL(value);
    if (url.protocol !== 'https:' && ![loopback,'localhost','[::1]'].includes(url.hostname)) throw new Error();
    return url.origin + url.pathname.replace(/\/$/,'').replace(/\/v1$/,'') + '/v1';
  } catch { throw new Error('服务地址无效，非本机请使用 HTTPS，不要包含凭据或查询参数'); }
}

function diagnosis(error) {
  if (error?.name === 'TimeoutError') return '模型目录查询超时';
  return /^(服务地址无效|需要服务的 API 认证|服务认证失败|读取模型目录失败|模型目录格式错误)/.test(error?.message)
    ? error.message : '模型目录连接失败，请检查地址与服务状态';
}

function settings(options) {
  const keys = ['port', 'maxConcurrency', 'requestTimeoutMs', 'statusMode', 'diagnostics', 'transport'];
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !keys.includes(key))) throw new Error('插件配置字段无效');
  const {port, maxConcurrency = 5, requestTimeoutMs = 150000,
    statusMode = 'pool', diagnostics = false, transport = fetch} = options;
  if (port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535)) {
    throw new Error('服务端口无效');
  }
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 5 ||
      !Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1000 || requestTimeoutMs > 600000 ||
      (!supportsDetails(statusMode) && !['pool', 'health', 'off'].includes(statusMode)) || typeof diagnostics !== 'boolean' ||
      typeof transport !== 'function') throw new Error('插件配置值无效');
  return {port, maxConcurrency, requestTimeoutMs, statusMode, diagnostics, transport};
}

export default async function studio(input, options = {}) {
  const {port, maxConcurrency, requestTimeoutMs, statusMode, diagnostics, transport} = settings(options);
  const local = port ? `http://${loopback}:${port}/v1` : '';
  if (!port && statusMode === 'managed') throw new Error('管理器模式需要本机端口');
  const actions = input?.magpie?.cardActions === true && statusMode !== 'off';
  let listed;

  function endpointFor(auth) {
    const saved = auth?.metadata?.studioURL;
    const fixed = auth?.metadata?.studioMode === 'fixed';
    if (local && fixed && saved === local) return local;
    if (!local && !fixed && saved) return normalize(saved);
    throw new Error('服务地址或端口已变更，请重新连接 Studio Lab');
  }

  function verifyConnection(current, baseURL, key) {
    if (!current || current.type !== 'api' || current.key !== key || endpointFor(current) !== baseURL) {
      throw new Error('连接已变更，请刷新模型');
    }
  }

  async function discover(auth, signal) {
    const baseURL = endpointFor(auth);
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(5000);
    const deadline = signal ? AbortSignal.any([signal,timeout]) : timeout;
    const authHeaders = headers(auth);
    let response;
    try {
      response = await transport(`${baseURL}/models`, {
        headers:authHeaders, credentials:'omit', redirect:'error', signal:deadline
      });
    } catch {
      deadline.throwIfAborted();
      throw new Error('模型目录连接失败');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401) {
        throw Object.assign(new Error('服务认证失败（401），请重新连接 Studio Lab'), {signIn:'expired'});
      }
      throw new Error(`读取模型目录失败（${response.status}）`);
    }
    const payload = await response.json().catch(() => null);
    deadline.throwIfAborted();
    const models = catalog(payload?.data, baseURL);
    listed = {baseURL, key:auth.key, ids:new Set(Object.keys(models))};
    return models;
  }

  const method = {
    type:'api',label:port ? '连接本机 AIStudio2API' : '连接已有 AIStudio2API',
    prompts:[
      ...(port ? [] : [{type:'text',key:'address',message:'服务地址（支持 /v1，非本机需 HTTPS）'}]),
      {type:'password',key:'secret',message:'模型 API Key'}
    ],
    async authorize(inputs, {signal} = {}) {
      try {
        const metadata = local ? {studioURL:local, studioMode:'fixed'} : {studioURL:normalize(inputs?.address)};
        const login = {type:'api',key:inputs?.secret,metadata};
        await discover(login,signal);
        return {type:'success',key:login.key,metadata};
      } catch (error) {
        signal?.throwIfAborted();
        return {type:'failed',error:diagnosis(error)};
      }
    }
  };

  return {
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[id] ??= {name:manifest.magpie.name, npm, api:local, models:{}};
    },
    auth:{
      provider:id, icon:manifest.magpie.icon, single:true, maxConcurrency,
      async loader(getAuth) {
        const auth = await readAuth(getAuth);
        if (!auth) return {};
        const baseURL = endpointFor(auth);
        headers(auth);
        const key = auth.key;
        const endpoint = `${baseURL}/chat/completions`;
        return {
          baseURL, apiKey:key,
          async fetch(input, init) {
            let request;
            try { request = new Request(input, init); }
            catch { throw new Error('请求无效'); }
            if (request.url !== endpoint || request.method !== 'POST') throw new Error('仅支持指定服务的对话接口');
            request.signal.throwIfAborted();
            let body;
            try { body = await request.text(); }
            catch {
              request.signal.throwIfAborted();
              throw new Error('读取请求失败');
            }
            request.signal.throwIfAborted();
            let model;
            try { model = JSON.parse(body)?.model; } catch { throw new Error('请求格式错误'); }
            const current = await readAuth(getAuth);
            verifyConnection(current,baseURL,key);
            if (typeof model !== 'string') throw new Error('Studio Lab 不支持该模型');
            // A cold host may receive a request from Magpie's cached directory.
            if (listed?.baseURL !== baseURL || listed.key !== key) {
              await discover(current,request.signal);
              verifyConnection(await readAuth(getAuth),baseURL,key);
            }
            if (listed?.baseURL !== baseURL || listed.key !== key || !listed.ids.has(model)) {
              throw new Error('Studio Lab 不支持该模型');
            }
            const outgoing = headers(current);
            outgoing.set('content-type','application/json');
            request.signal.throwIfAborted();
            return forward(endpoint, {method:'POST', headers:outgoing, body, signal:request.signal},
              {transport, requestTimeoutMs, diagnostics, model});
          }
        };
      },
      async usage(getAuth, _provider, {signal} = {}) {
        const auth = !port && getAuth ? await readAuth(getAuth) : null;
        const baseURL = auth ? endpointFor(auth) : local;
        const card = await readStatus({port,baseURL,statusMode,transport,maxConcurrency,details:true,actions},signal);
        if (auth && supportsDetails(statusMode)) verifyConnection(await readAuth(getAuth),baseURL,auth.key);
        if (actions && baseURL) card.actions = [
          {id:'refresh-status',label:'刷新状态'}, {id:'check-connection',label:'测试连接'},
          ...(card.actions ?? [])
        ];
        return card;
      },
      async action(getAuth, _provider, {id:action, signal} = {}) {
        signal?.throwIfAborted();
        if (!actions) throw new Error('不支持此操作');
        if (action === 'account-details' && supportsDetails(statusMode)) {
          const timeout = AbortSignal.timeout(5000);
          const deadline = signal ? AbortSignal.any([signal,timeout]) : timeout;
          try {
            const auth = !port && getAuth ? await readAuth(getAuth) : null;
            const baseURL = auth ? endpointFor(auth) : local;
            const data = await loadDetails({port,baseURL,statusMode,transport},deadline,true);
            if (auth) verifyConnection(await readAuth(getAuth),baseURL,auth.key);
            const view = accountView(data);
            if (view) return {message:view.message};
          } catch {
            signal?.throwIfAborted();
          }
          return {message:'账号明细暂不可用，请刷新状态'};
        }
        if (action === 'check-connection') {
          const auth = await readAuth(getAuth);
          const baseURL = endpointFor(auth);
          const key = auth.key;
          const state = await readStatus({port,baseURL,statusMode,transport,maxConcurrency},signal);
          signal?.throwIfAborted();
          verifyConnection(await readAuth(getAuth),baseURL,key);
          let result;
          try {
            const models = await discover(auth,signal);
            result = `模型目录可读（${Object.keys(models).length} 个对话模型）`;
          } catch (error) {
            signal?.throwIfAborted();
            result = diagnosis(error);
          }
          return {message:`${state.windows[0].display} · ${result}`};
        }
        if (action !== 'refresh-status' || (!port && !getAuth)) throw new Error('不支持此操作');
        return {message:'正在检查服务和账号池'};
      },
      methods:[method],
    },
    provider:{
      id,
      async models(_provider, {auth, signal} = {}) {
        return auth ? discover(auth,signal) : {};
      }
    }
  };
}
