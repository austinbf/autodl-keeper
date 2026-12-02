/* Browser-session mode. No credential is read, stored, or sent to GitHub. */
const ALARM = 'autodl-keeper-progress';
let advancing = false;

async function findTab(preferredId) {
  if (preferredId) {
    try {
      const tab = await chrome.tabs.get(preferredId);
      if (tab.url?.startsWith('https://www.autodl.com/console/instance/list')) return tab;
    } catch (_) { /* The tab was closed. */ }
  }
  const tabs = await chrome.tabs.query({url: 'https://www.autodl.com/console/instance/list*'});
  if (!tabs.length) throw new Error('请在 Edge 中打开已登录的 AutoDL 普通容器实例列表页');
  return tabs.find((tab) => tab.active) || tabs[0];
}

async function ask(tabId, action, uuid) {
  let answer;
  try {
    answer = await chrome.tabs.sendMessage(tabId, {action, uuid});
  } catch (_) {
    try {
      await chrome.scripting.executeScript({target: {tabId}, files: ['content.js']});
      answer = await chrome.tabs.sendMessage(tabId, {action, uuid});
    } catch (_) {
      throw new Error('无法读取 AutoDL 页面；请确认已登录并打开普通容器实例列表');
    }
  }
  if (!answer?.ok) throw new Error(answer?.error || 'AutoDL 页面没有响应');
  return answer;
}

async function snapshotAfterReload(tabId) {
  let lastError;
  for (let attempt = 0; attempt < 12; attempt++) {
    try { return (await ask(tabId, 'snapshot')).instances; }
    catch (error) {
      lastError = error;
      if (!/未找到实例表格|无法读取 AutoDL 页面/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw lastError;
}

async function storedJob() {
  const {job} = await chrome.storage.local.get('job');
  return job || {state: 'idle', events: []};
}

async function saveJob(job) {
  await chrome.storage.local.set({job});
}

async function notify(title, message) {
  try {
    await chrome.notifications.create({type: 'basic', iconUrl: 'icons/icon-128.png', title, message});
  } catch (_) { /* The job state is still visible in the popup. */ }
}

async function fail(job, error) {
  job.state = 'failed';
  job.events.push(`批次停止：${error.message}`);
  job.completedAt = Date.now();
  await saveJob(job);
  await notify('AutoDL Keeper 需要检查', error.message);
}

function waitForReload(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('AutoDL 页面刷新超时'));
    }, 30000);
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(resolve, 500);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.reload(tabId).catch((error) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      reject(error);
    });
  });
}

async function advance() {
  if (advancing) return;
  advancing = true;
  let job = await storedJob();
  try {
    if (job.state !== 'running') return;
    const tab = await findTab(job.tabId);
    if (tab.id !== job.tabId) throw new Error('执行时使用的 AutoDL 标签页已关闭，请检查实例状态');
    if (job.phase !== 'start') await waitForReload(tab.id);
    const instances = await snapshotAfterReload(tab.id);
    const current = job.queue[0];
    const item = instances.find((entry) => entry.uuid === current);
    if (!item) throw new Error(`${current} 未出现在当前页面，请检查筛选和分页`);

    if (job.phase === 'start') {
      if (item.status !== 'shutdown') throw new Error(`${current} 已不在关机状态`);
      job.phase = 'starting';
      job.deadline = Date.now() + 4 * 60000;
      await saveJob(job);
      await ask(tab.id, 'startNoGpu', current);
      job.events.push(`${current} · 已请求无卡开机`);
      job.phase = 'wait_running';
      await saveJob(job);
      return;
    }

    if (job.phase === 'starting' || job.phase === 'wait_running') {
      if (item.status === 'running' && item.sub_status.includes('无卡')) {
        job.events.push(`${current} · 已确认无卡运行`);
        job.phase = 'stopping';
        job.deadline = Date.now() + 4 * 60000;
        await saveJob(job);
        await ask(tab.id, 'powerOff', current);
        job.events.push(`${current} · 已请求关机`);
        job.phase = 'wait_shutdown';
        await saveJob(job);
        return;
      }
      if (Date.now() > job.deadline) throw new Error(`${current} 未确认无卡运行；请立即在控制台检查是否正在计费`);
      return;
    }

    if (job.phase === 'stopping' || job.phase === 'wait_shutdown') {
      if (item.status === 'shutdown') {
        job.events.push(`${current} · 已确认关机`);
        job.queue.shift();
        if (!job.queue.length) {
          job.state = 'done';
          job.completedAt = Date.now();
          await notify('AutoDL Keeper', '所选实例均已确认关机');
        } else {
          job.phase = 'start';
          job.deadline = null;
        }
        await saveJob(job);
        return;
      }
      if (job.phase === 'stopping' && item.status === 'running' && item.sub_status.includes('无卡')) {
        await ask(tab.id, 'powerOff', current);
        job.phase = 'wait_shutdown';
        await saveJob(job);
        return;
      }
      if (Date.now() > job.deadline) throw new Error(`${current} 关机未确认；请立即在控制台检查`);
    }
  } catch (error) {
    await fail(job, error);
  } finally {
    advancing = false;
  }
}

chrome.alarms.create(ALARM, {periodInMinutes: 1});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) void advance();
});
chrome.runtime.onStartup.addListener(() => void advance());

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  (async () => {
    if (message?.action === 'status') return {ok: true, job: await storedJob()};
    if (message?.action === 'list') {
      const tab = await findTab();
      return {ok: true, instances: (await ask(tab.id, 'snapshot')).instances};
    }
    if (message?.action === 'run') {
      const current = await storedJob();
      if (current.state === 'running') throw new Error('已有批次正在运行');
      const uuids = message.uuids;
      if (!Array.isArray(uuids) || !uuids.length || uuids.length !== new Set(uuids).size ||
          uuids.some((uuid) => typeof uuid !== 'string' || !/^(?:pro-)?[0-9a-f]{8,12}-[0-9a-f]{8,12}$/i.test(uuid))) {
        throw new Error('请选择有效的实例');
      }
      const tab = await findTab();
      const instances = (await ask(tab.id, 'snapshot')).instances;
      if (uuids.some((uuid) => !instances.some((item) => item.uuid === uuid && item.status === 'shutdown'))) {
        throw new Error('所选实例必须全部处于已关机状态且在当前页面可见');
      }
      await saveJob({state: 'running', phase: 'start', tabId: tab.id, queue: uuids,
        events: [`开始处理 ${uuids.length} 台实例`], startedAt: Date.now()});
      void advance();
      return {ok: true};
    }
    throw new Error('未知操作');
  })().then(respond, (error) => respond({ok: false, error: error.message}));
  return true;
});
