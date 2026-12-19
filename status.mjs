import {readAccounts} from './accounts.mjs';
import {createConnection} from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const loopback = [127,0,0,1].join('.');

// Display-only windows: worker counts must never affect Magpie quota routing.
function card(service, limit, rows = []) {
  return {signIn:'kept', windows:[{name:'服务',display:service}, ...rows,
    {name:'并发上限',display:`${limit} 个请求`}]};
}

function summary(data, limit, details = false, actions = false) {
  if (typeof data?.ready !== 'boolean') return card('状态格式错误',limit);
  const {total,ready,busy,cooldown,auth_required:login} = data.accounts ?? {};
  const other = total - ready - busy - cooldown - login;
  if (![total,ready,busy,cooldown,login,other].every(count) || (data.ready && ready + busy === 0)) {
    return card('账号计数异常',limit);
  }
  const rows = [];
  const add = (name,display) => rows.push({name,display});
  if (login) add('需登录',`${login} 个账号`);
  if (cooldown) add('冷却中',`${cooldown} 个账号`);
  if (other) add('其他状态',`${other} 个账号`);
  add('账号池',`共 ${total} · 空闲 ${ready} · 忙碌 ${busy}`);
  if (count(data.active_requests)) add('处理中',`${data.active_requests} 个请求`);
  const service = !data.ready ? '未就绪' : ready === 0 ? '全部占用' :
    login || cooldown || other ? '部分可用' : '已就绪';
  const result = card(service,limit,rows);
  if (details && total) {
    const view = accountView(data);
    if (view) {
      result.windows.push(...view.windows);
      if (actions) result.actions = [{id:'account-details',label:'查看详情'}];
    } else {
      result.windows.push({name:'账号明细',display:total > 5 ? '超过 5 个账号，仅显示汇总' : '暂不可用，请检查服务或管理器版本'});
    }
  }
  return result;
}

const states = new Map([
  ['ready','空闲'], ['busy','忙碌'], ['cooldown','冷却中'], ['auth_required','需登录'],
  ['restricted','受限'], ['unavailable','不可用'], ['disabled','已停用']
]);
const count = n => Number.isSafeInteger(n) && n >= 0;

function todayStats(stats) {
  if (!Array.isArray(stats) || stats.length !== 5 || !stats.every(count)) return null;
  const [total,ok,failed,canceled,limited] = stats;
  if (ok + failed + canceled !== total || limited > total) return null;
  const done = ok + failed;
  const rate = done ? (100 * ok / done).toFixed(1).replace(/\.0$/,'') + '%' : '—';
  return {brief:`今日 ${total} 次 · 成功 ${rate}` + (limited ? ` · 限流 ${limited}` : ''),
    line:`成功 ${ok} · 失败 ${failed} · 取消 ${canceled} · 限流 ${limited}`};
}

function cooldownText(row, at) {
  const times = row.cooldown;
  if (!times || typeof times !== 'object' || Array.isArray(times)) return '冷却时间未知';
  const labels = [];
  for (const [key,label] of [['global','全局'],['model','模型']]) {
    const end = times[key];
    if (end === undefined) continue;
    if (!count(end) || end < at) return '冷却时间未知';
    labels.push(`${label}冷却${key === 'model' ? '最早' : ''} ${Math.max(1,Math.ceil((end-at)/60))} 分钟`);
  }
  return labels.join(' · ') || (row.state === 'cooldown' ? '冷却时间未知' : '');
}

// Only allowlisted names and numbers reach either surface, even with a mismatched manager.
export function accountView(data) {
  const {rows,at} = data ?? {};
  if (!Array.isArray(rows) || !rows.length || rows.length > 5 ||
      rows.length !== data.accounts?.total || !count(at) || at > 253402271999) return null;
  const windows = [];
  const clock = new Date((at + 8*3600)*1000).toISOString().slice(5,16).replace('T',' ');
  const lines = [`今日请求 · 北京时间 ${clock}（成功率不计取消）`];
  for (const [i,row] of rows.entries()) {
    if (!states.has(row?.state) || !count(row.active) || row.active > 1) return null;
    const tier = ['Free','Plus','Pro','Ultra'].includes(row.tier) ? row.tier : '套餐未知';
    const state = states.get(row.state);
    const today = todayStats(row.today);
    const cooldown = cooldownText(row,at);
    const name = `账号 ${i+1} · ${tier} · ${state}` + (row.active ? ` ${row.active} 个请求` : '');
    const display = [today?.brief ?? '今日统计不可用',cooldown].filter(Boolean).join(' · ');
    windows.push({name,display});
    lines.push(`${i+1} · ${today?.line ?? '统计不可用'}`);
  }
  const message = lines.join('\n');
  return {windows,message:message.length <= 300 ? message : '统计内容过长，请在后台查看'};
}

// The private manager checks its child and returns only anonymous status data.
export function managerSummary(port, signal, details = false) {
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const path = join(homedir(),'.config/magpie-studio-lab/control.sock');
    const socket = createConnection({path,signal});
    let body = '';
    socket.once('connect', () => socket.write(details ? 'details' : 'summary'));
    socket.on('data', bytes => {
      if (body.length + bytes.length > (details ? 4096 : 1024)) return socket.destroy(new Error('状态响应过长'));
      body += bytes.toString('ascii');
    });
    socket.once('error',reject);
    socket.once('end', () => {
      try {
        // Managers before 1.3 reject the new verb. Keep their summary available.
        if (details && body === 'blocked') return resolve(managerSummary(port,signal));
        const data = JSON.parse(body);
        if (data?.port !== port) throw new Error('服务不匹配');
        resolve(data);
      } catch (error) { reject(error); }
    });
    socket.once('close', () => reject(new Error('连接已关闭')));
  });
}

export function supportsDetails(mode) {
  return ['details','authenticated','managed'].includes(mode);
}

export async function loadDetails({port,baseURL,statusMode,transport}, signal, details) {
  if (statusMode === 'managed') return managerSummary(port,signal,details);
  if (!baseURL) return {error:'请先连接已有服务'};
  const data = await readAccounts({baseURL,transport,signal,authenticated:statusMode === 'authenticated',details});
  signal.throwIfAborted();
  return data;
}

export async function readStatus({port,baseURL,statusMode,transport,maxConcurrency:limit,details=false,actions=false}, signal) {
  const message = text => card(text,limit);
  if (statusMode === 'off') return message('查询已关闭');
  if (!baseURL) return message('请先连接已有服务');
  if (signal?.aborted) return message('已取消');
  const health = statusMode === 'health';
  const timeout = AbortSignal.timeout(supportsDetails(statusMode) ? 5000 : 3000);
  const deadline = signal ? AbortSignal.any([signal,timeout]) : timeout;
  try {
    if (supportsDetails(statusMode)) {
      const data = await loadDetails({port,baseURL,statusMode,transport},deadline,details);
      if (data?.error && statusMode !== 'managed') return message(data.error);
      return summary(data,limit,details,actions);
    }
    const path = health ? '/health' : '/api/status';
    const response = await transport(`${baseURL.slice(0,-3)}${path}`, {
      redirect:'error', credentials:'omit', signal:deadline
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (!health && [401,403].includes(response.status)) return message('账号统计需管理认证');
      return message('状态接口不可用');
    }
    const data = await response.json().catch(() => null);
    deadline.throwIfAborted();
    if (health) return message(data?.status === 'ok' ? '进程在线' : '健康检查异常');
    const result = summary(data,limit);
    if (/^v?\d+\.\d+\.\d+$/.test(data?.version)) {
      result.windows.splice(1,0,{name:'服务版本',display:data.version});
    }
    return result;
  } catch {
    if (signal?.aborted) return message('已取消');
    return message(timeout.aborted ? '查询超时' :
      statusMode === 'managed' ? '管理器状态不可用' : '连接失败');
  }
}
