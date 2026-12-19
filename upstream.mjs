const hints = {
  invalid_request:'请求格式有误，请检查输入',
  authentication_failed:'认证失败，请检查来源连接',
  access_denied:'访问被拒，请检查账号权限',
  not_found:'未找到模型或接口，请刷新模型列表',
  request_timeout:'请求超时，请稍后再试',
  rate_limit:'请求受限，请稍后再试',
  backend_unreachable:'后端连接异常，请检查本机服务',
  backend_busy:'服务暂不可用，请稍后再试',
  backend_timeout:'后端响应超时，请稍后再试',
  backend_error:'服务返回错误',
  invalid_response:'响应格式异常，请检查服务端口'
};

// Do not include exceptions, request data, upstream messages or arbitrary headers in diagnostics.
function failure(status, diagnostics, retry, {invalidResponse, modelLimited} = {}) {
  const code = invalidResponse ? 'invalid_response' : ({400:'invalid_request', 401:'authentication_failed', 403:'access_denied',
    404:'not_found', 408:'request_timeout', 429:'rate_limit', 502:'backend_unreachable',
    503:'backend_busy', 504:'backend_timeout'})[status] ?? 'backend_error';
  if (diagnostics) console.warn(`[studio-lab] chat ${status} ${code}`);
  const headers = {};
  if (status === 429 || status === 503) {
    if (/^\d{1,6}$/.test(retry)) headers['retry-after'] = retry;
    else if (retry && new Date(retry).toUTCString() === retry && Number.isFinite(Date.parse(retry))) {
      headers['retry-after'] = retry;
    }
  }
  // Magpie 0.1.6658 modelCooling recognizes this exact wording without a model ID.
  const scope = modelLimited ? ' All credentials for the requested model are cooling down.' : '';
  const message = `Studio Lab · ${hints[code]}（${status}）${scope}`;
  return Response.json({error:{message,type:'upstream_error',code}}, {status,headers});
}

// AIStudio2API 0.4.1 AllCoolingError names a model even for account-wide limits.
// Require the matching request AND the explicit per-model plan refusal.
const coolingTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d); Plan limit: /;
const refusal = /^You've reached your usage limit for this model \(resets in (?:\d+ hours?(?:, \d+ minutes?)?|\d+ minutes?)\)\. /;
const advice = 'Retry with an alternative Gemini model or upgrade your Google AI plan for higher limits.';
const retryTail = /^(?: To (?:[a-zA-Z]+ ){1,5}to https:\/\/\S+)?(?: Please try again in \d+s\.)?$/;

function isModelLimit(message, model) {
  const prefix = `All available accounts for model ${model} are cooling down, earliest available at `;
  if (typeof message !== 'string' || !message.startsWith(prefix)) return false;
  let rest = message.slice(prefix.length);
  for (const pattern of [coolingTime,refusal]) {
    const match = pattern.exec(rest);
    if (!match) return false;
    rest = rest.slice(match[0].length);
  }
  return rest.startsWith(advice) && retryTail.test(rest.slice(advice.length));
}

async function modelCooldown(body, model, signal) {
  const reader = body.getReader();
  const deadline = AbortSignal.any([signal,AbortSignal.timeout(500)]);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener('abort',cancel,{once:true});
  try {
    const bytes = new Uint8Array(8192);
    let size = 0;
    while (!deadline.aborted) {
      const {done,value} = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) return false;
      bytes.set(value,size);
      size += value.byteLength;
    }
    if (deadline.aborted) return false;
    const {error} = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));
    return error?.type === 'requests' && error.code === 'rate_limit_exceeded' &&
      isModelLimit(error.message,model);
  } catch {
    return false;
  } finally {
    deadline.removeEventListener('abort',cancel);
    cancel();
  }
}

const researchMax = 'deep-research-max-preview-04-2026';

export async function forward(endpoint, init, {transport, requestTimeoutMs, diagnostics, model}) {
  // Research can send headers and heartbeats minutes before the first result.
  const research = model === researchMax || model === researchMax+'-search';
  const headersOnly = research ? null : new AbortController();
  const timer = headersOnly && setTimeout(() => headersOnly.abort(), requestTimeoutMs);
  const timeout = headersOnly?.signal ?? AbortSignal.timeout(600_000);
  const signal = AbortSignal.any([init.signal,timeout]);
  let response;
  try {
    response = await transport(endpoint, {...init,signal,credentials:'omit',redirect:'error'});
  } catch {
    init.signal.throwIfAborted();
    return failure(timeout.aborted ? 504 : 502, diagnostics);
  } finally {
    if (headersOnly) clearTimeout(timer);
  }
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok) {
    const status = response.status >= 400 ? response.status : 502;
    let modelLimited = false;
    if (status === 429 && type === 'application/json' && response.body) {
      modelLimited = await modelCooldown(response.body,model,init.signal);
      init.signal.throwIfAborted();
    } else {
      void response.body?.cancel().catch(() => {});
    }
    return failure(status, diagnostics, response.headers.get('retry-after'), {modelLimited});
  }
  const headers = new Headers();
  if (type !== 'text/event-stream' && type !== 'application/json') {
    void response.body?.cancel().catch(() => {});
    return failure(502, diagnostics, null, {invalidResponse:true});
  }
  headers.set('content-type',type);
  return new Response(response.body, {status:response.status,headers});
}
