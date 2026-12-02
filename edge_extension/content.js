/* Operates only on the user's already signed-in AutoDL instance-list page. */
(() => {
  if (globalThis.__autodlKeeperContentReady) return;
  globalThis.__autodlKeeperContentReady = true;

  const ID = /\b(?:pro-)?[0-9a-f]{8,12}-[0-9a-f]{8,12}\b/i;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (element) => !!element && element.getClientRects().length > 0;
  const text = (element) => (element?.innerText || '').replace(/\s+/g, ' ').trim();
  const rows = () => [...document.querySelectorAll('table.el-table__body tbody tr')].filter(visible);

  function readRow(row) {
    const cells = [...row.querySelectorAll('td')];
    const first = cells[0]?.innerText || '';
    const uuid = first.match(ID)?.[0];
    if (!uuid) throw new Error('实例 ID 无法识别；请刷新 AutoDL 页面');
    const statusText = text(cells[1]);
    const status = statusText.includes('已关机') ? 'shutdown'
      : statusText.includes('运行中') ? 'running' : 'unknown';
    const release = (row.innerText || '').match(/\d+天\d+小时\d+分后释放|\d+小时\d+分后释放|\d+分后释放/);
    return {
      uuid,
      name: first.split('\n').map((line) => line.trim()).find(Boolean) || uuid,
      status,
      sub_status: statusText,
      release_text: release?.[0] || ''
    };
  }

  function snapshot() {
    const found = rows();
    if (!found.length) throw new Error('未找到实例表格；请确认已登录并打开普通容器实例列表');
    const totalText = text(document.querySelector('.el-pagination__total'));
    const total = Number(totalText.match(/\d+/)?.[0]);
    if (total && total !== found.length) throw new Error(`页面显示 ${found.length}/${total} 台实例；请取消筛选并显示全部实例`);
    const instances = found.map(readRow);
    if (new Set(instances.map((item) => item.uuid)).size !== instances.length) {
      throw new Error('页面中有重复实例 ID，操作已停止');
    }
    return instances;
  }

  function target(uuid) {
    snapshot();
    const row = rows().find((candidate) => readRow(candidate).uuid === uuid);
    if (!row) throw new Error('目标实例未出现在当前页面');
    return {row, item: readRow(row)};
  }

  function shownModal() {
    return [...document.querySelectorAll('.el-dialog__wrapper, .el-message-box__wrapper')]
      .find((element) => visible(element) && getComputedStyle(element).display !== 'none');
  }

  function confirmModal(expectedText) {
    const modal = shownModal();
    if (!modal) return;
    if (!text(modal).includes(expectedText)) throw new Error(`确认弹窗未明确显示“${expectedText}”，已停止`);
    const buttons = [...modal.querySelectorAll('button')].filter(visible);
    const confirm = buttons.find((button) => /^(确定|确认|立即开机|立即关机|开机|关机)$/.test(text(button)) &&
      !button.disabled && (button.classList.contains('el-button--primary') || buttons.length === 1));
    if (!confirm) throw new Error('未找到明确的确认按钮，已停止');
    confirm.click();
  }

  async function startNoGpu(uuid) {
    const {row, item} = target(uuid);
    if (item.status !== 'shutdown') throw new Error('目标不在已关机状态，未执行开机');
    const buttons = [...row.querySelectorAll('button')].filter((button) => visible(button) && !button.disabled);
    let action = buttons.find((button) => text(button) === '无卡开机');
    if (!action) {
      const more = buttons.find((button) => text(button) === '更多');
      if (!more) throw new Error('未找到明确的无卡开机入口；不会点击普通开机');
      more.click();
      await wait(250);
      action = [...document.querySelectorAll('.el-dropdown-menu__item')]
        .find((element) => visible(element) && text(element) === '无卡开机');
    }
    if (!action) throw new Error('菜单中没有明确的“无卡开机”；不会点击普通开机');
    action.click();
    await wait(250);
    confirmModal('无卡');
    return {ok: true};
  }

  async function powerOff(uuid) {
    const {row, item} = target(uuid);
    if (item.status === 'shutdown') return {ok: true};
    if (item.status !== 'running' || !item.sub_status.includes('无卡')) {
      throw new Error('未确认目标处于无卡运行状态，未自动关机');
    }
    const button = [...row.querySelectorAll('button')]
      .find((element) => visible(element) && !element.disabled && text(element) === '关机');
    if (!button) throw new Error('未找到目标实例的关机按钮');
    button.click();
    await wait(250);
    confirmModal('关机');
    return {ok: true};
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!['snapshot', 'startNoGpu', 'powerOff'].includes(message?.action)) return;
    Promise.resolve().then(async () => {
      if (message.action === 'snapshot') return {ok: true, instances: snapshot()};
      if (typeof message.uuid !== 'string' || !ID.test(message.uuid)) throw new Error('目标实例 ID 无效');
      return message.action === 'startNoGpu' ? startNoGpu(message.uuid) : powerOff(message.uuid);
    }).then(respond, (error) => respond({ok: false, error: error.message}));
    return true;
  });
})();
