// Read only the fields used by the status card. Never return backend objects,
// identities, labels, model names or raw error text to the plugin host.
const count = n => Number.isSafeInteger(n) && n >= 0;
const validString = s => typeof s === 'string' && s.trim().length > 0;
const requireValid = value => { if (!value) throw new Error('账号统计不可用'); };

async function json(response) {
  if (!response.body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    void response.body?.cancel().catch(() => {});
    throw new Error('状态格式错误');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      requireValid(size <= 1024 * 1024);
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function daily(report, labels, start, now) {
  requireValid(Date.parse(report.from) === start && Date.parse(report.to) === now);
  const groups = report.groups?.account;
  requireValid(Array.isArray(groups) && new Set(labels).size === labels.length && labels.every(validString));
  const usage = new Map();
  let total = 0;
  for (const g of groups) {
    const values = [g.requests,g.succeeded,g.failed,g.canceled,g.rate_limited];
    requireValid(labels.includes(g.key) && !usage.has(g.key) && values.every(count));
    requireValid(g.requests === g.succeeded + g.failed + g.canceled && g.rate_limited <= g.requests);
    total += g.requests;
    usage.set(g.key,values);
  }
  requireValid(count(total) && total === report.totals?.requests);
  return labels.map(label => usage.get(label) ?? [0,0,0,0,0]);
}

function cooldowns(report, ids, now) {
  requireValid(Array.isArray(report.cooldowns));
  const byId = new Map(ids.map(id => [id,{}]));
  for (const item of report.cooldowns) {
    requireValid(['playground','build','assistant'].includes(item.channel));
    if (item.channel !== 'playground') continue;
    const row = byId.get(item.account_id);
    const end = Date.parse(item.until);
    requireValid(row && validString(item.scope) && validString(item.until) && Number.isFinite(end));
    if (end <= now) continue;
    const key = item.scope === '*' ? 'global' : 'model';
    row[key] = Math.min(row[key] ?? Infinity, Math.ceil(end/1000));
  }
  return ids.map(id => byId.get(id));
}

async function enrich(data, read) {
  const list = (await read('accounts')).accounts;
  requireValid(Array.isArray(list) && list.length === data.accounts.total && list.length <= 5);
  const ids = list.map(a => a.id);
  requireValid(ids.every(validString) && new Set(ids).size === list.length);
  const rows = list.map(a => {
    requireValid(['ready','busy','cooldown','auth_required','restricted','disabled','unavailable'].includes(a.state));
    requireValid(count(a.active_requests) && a.active_requests <= 1);
    return {tier:['Free','Plus','Pro','Ultra'].includes(a.benefit_tier) ? a.benefit_tier : 'Unknown',
      state:a.state, active:a.active_requests};
  });
  // Use one account snapshot for both the pool counts and the detail rows.
  const accounts = {total:rows.length};
  for (const key of ['ready','busy','cooldown','auth_required']) {
    accounts[key] = rows.filter(r => r.state === key).length;
  }
  requireValid(!data.ready || accounts.ready + accounts.busy > 0);
  const now = Date.now();
  const start = Math.floor((now + 28800000)/86400000)*86400000 - 28800000;
  const query = new URLSearchParams({from:new Date(start).toISOString(),to:new Date(now).toISOString(),
    tz:'Asia/Shanghai',bucket:'86400'});
  // Missing optional metrics are unknown. Only a complete usage report can imply zero.
  const [usage,limits] = await Promise.allSettled([
    (async () => {
      requireValid(start < now);
      return daily(await read('usage?'+query), list.map(a => a.label), start, now);
    })(),
    read('cooldowns').then(report => cooldowns(report,ids,now))
  ]);
  rows.forEach((row,i) => {
    if (usage.status === 'fulfilled') row.today = usage.value[i];
    if (limits.status === 'fulfilled') row.cooldown = limits.value[i];
  });
  const active_requests = rows.reduce((total,row) => total + row.active,0);
  return {ready:data.ready,accounts,active_requests,at:Math.floor(now/1000),rows};
}

// One temporary admin session per read. The operator must explicitly bind the
// credentials to the exact HTTPS API base, including the reverse proxy prefix.
let retryAfter = 0;
let loggingIn = false;
export async function readAccounts({baseURL, transport, signal, authenticated, details}) {
  const root = baseURL.slice(0,-3) + '/api/';
  // The card and its detail action each have 5 s. Reserve a full second for
  // independent logout and 200 ms of headroom, even when every read is slow.
  const logoutMs = 1000;
  const reads = authenticated ? AbortSignal.any([signal, AbortSignal.timeout(5000 - logoutMs - 200)]) : signal;
  let cookie;
  async function request(path, body, deadline) {
    deadline.throwIfAborted();
    const headers = new Headers({accept:'application/json'});
    if (cookie) headers.set('cookie',cookie);
    if (body) headers.set('content-type','application/json');
    const response = await transport(root+path,{
      method:body ? 'POST' : 'GET', body:body && JSON.stringify(body),
      headers, signal:deadline, credentials:'omit',redirect:'error',cache:'no-store'
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error([401,403].includes(response.status) ? 'denied' : 'unavailable');
    }
    return response;
  }
  // Leave room for the card to render when an optional endpoint stalls.
  const read = async path => {
    const deadline = AbortSignal.any([reads,AbortSignal.timeout(path === 'status' ? 1500 : 1000)]);
    return json(await request(path,undefined,deadline));
  };
  try {
    if (authenticated) {
      const {STUDIO_LAB_ADMIN_URL:url,STUDIO_LAB_ADMIN_USER:username,STUDIO_LAB_ADMIN_PASSWORD:password} = process.env;
      if (!baseURL.startsWith('https://') || url !== baseURL || !validString(username) || !validString(password)) {
        return {error:'请核对管理授权和 HTTPS 地址'};
      }
      if (loggingIn || Date.now() < retryAfter) return {error:'请检查管理认证，稍后再试'};
      loggingIn = true;
      try {
        const response = await request('auth/login',{username,password,remember:false},
          AbortSignal.any([reads,AbortSignal.timeout(1200)]));
        void response.body?.cancel().catch(() => {});
        cookie = /^aistudio_admin=[A-Za-z0-9_-]{16,256}(?=;|$)/.exec(response.headers.get('set-cookie'))?.[0];
        requireValid(cookie);
      } catch {
        if (!signal.aborted) retryAfter = Date.now()+60000;
        return {error:'管理登录失败，请检查授权'};
      } finally {
        loggingIn = false;
      }
    }
    const status = await read('status');
    const data = {ready:status.ready,accounts:status.accounts,active_requests:status.active_requests};
    if (!details || !count(data.accounts?.total) || !data.accounts.total || data.accounts.total > 5) return data;
    try { return await enrich(data,read); }
    catch { return data; }
  } catch (error) {
    return {error:error?.message === 'denied' ? '账号统计需管理认证' : '账号统计暂不可用'};
  } finally {
    if (cookie) {
      // The caller may already have cancelled. Bound cleanup independently.
      try {
        const response = await request('auth/logout',{},AbortSignal.timeout(logoutMs));
        void response.body?.cancel().catch(() => {});
      } catch { /* The server also expires non-remembered sessions. */ }
    }
  }
}
