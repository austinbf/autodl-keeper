const byId = (id) => document.getElementById(id);
let items = [];
let busy = false;
const selected = () => [...document.querySelectorAll('#list input:checked')].map((input) => input.value);

function request(action, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({action, ...extra}, (result) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!result?.ok) return reject(new Error(result?.error || '扩展后台没有响应'));
      resolve(result);
    });
  });
}

function render() {
  const list = byId('list');
  const checked = new Set(selected());
  list.replaceChildren();
  for (const item of items) {
    const label = document.createElement('label');
    label.className = 'instance';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = item.uuid;
    input.disabled = busy || item.status !== 'shutdown';
    input.checked = !input.disabled && checked.has(item.uuid);
    const details = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = `${item.name} · ${item.status === 'shutdown' ? '已关机' : item.status === 'running' ? '运行中' : item.status}`;
    const info = document.createElement('small');
    info.textContent = [item.uuid, item.sub_status, item.release_text].filter(Boolean).join(' · ');
    details.append(title, info);
    label.append(input, details);
    list.append(label);
  }
  byId('run').disabled = busy || !selected().length;
}

async function refresh() {
  try {
    const status = await request('status');
    busy = status.job?.state === 'running';
    byId('job-state').textContent = busy ? '正在逐台处理' : status.job?.state === 'failed' ? '上次批次失败，请查看日志' : status.job?.state === 'done' ? '上次批次已完成' : '无运行中的批次';
    const events = status.job?.events || [];
    byId('log-details').hidden = !events.length;
    byId('events').replaceChildren(...events.map((entry) => {
      const li = document.createElement('li'); li.textContent = entry; return li;
    }));
    const response = await request('list');
    items = response.instances;
    byId('state').textContent = '已连接到 AutoDL 实例列表页';
    byId('instance-status').textContent = `当前页面可见 ${items.length} 台实例`;
    render();
  } catch (error) {
    byId('state').textContent = '尚未连接到已登录的 AutoDL 实例列表页';
    byId('instance-status').textContent = error.message;
    items = [];
    render();
  }
}

byId('load').addEventListener('click', refresh);
byId('list').addEventListener('change', render);
byId('run').addEventListener('click', () => {
  byId('run-summary').textContent = `将逐台无卡开机、确认无卡状态后关机：${selected().length} 台。若页面没有明确的“无卡开机”入口，操作会停止。`;
  byId('run-confirmation').hidden = false;
});
byId('cancel-run').addEventListener('click', () => { byId('run-confirmation').hidden = true; });
byId('confirm-run').addEventListener('click', async () => {
  const uuids = selected();
  byId('run-confirmation').hidden = true;
  if (!uuids.length) return;
  try {
    await request('run', {uuids});
    byId('message').textContent = '批次已开始，可关闭弹窗；请保持 AutoDL 页面和 Edge 打开。';
    await refresh();
  } catch (error) {
    byId('message').textContent = error.message;
  }
});

refresh();
setInterval(refresh, 15000);
