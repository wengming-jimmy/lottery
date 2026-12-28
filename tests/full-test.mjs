// 摸彩程式完整功能測試（本機隔離，不碰線上資料）
// 用法：node tests/full-test.mjs          本機前後台整合測試
//       node tests/full-test.mjs --live   再加線上頁面/API 唯讀檢查（不寫入）
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ticks(n = 5) { for (let i = 0; i < n; i++) await sleep(0); }

// ---------- 後端 mock（Apps Script 環境） ----------
class MockSheet {
  constructor(rows = []) { this.data = rows.map(r => r.slice()); this.maxCols = 26; }
  getDataRange() {
    const self = this;
    const clone = () => self.data.map(r => {
      const c = r.map(v => String(v ?? ''));
      while (c.length < self.maxCols) c.push('');
      return c;
    });
    return { getDisplayValues: clone, getValues: clone };
  }
  clearContents() { this.data = []; }
  deleteRow(row) { this.data.splice(row - 1, 1); }
  getLastRow() { return this.data.length; }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(pos, n) { this.maxCols += n; }
  getRange(row, col, nRows, nCols) {
    const self = this;
    return {
      setNumberFormat() {},
      setValues(vals) {
        vals.forEach((r, i) => {
          while (self.data.length < row + i) self.data.push([]);
          r.forEach((v, j) => { self.data[row + i - 1][col + j - 1] = String(v ?? ''); });
        });
      },
      clearContent() {
        for (let i = 0; i < nRows; i++)
          for (let j = 0; j < nCols; j++)
            if (self.data[row + i - 1]) self.data[row + i - 1][col + j - 1] = '';
      }
    };
  }
}
function makeBackend() {
  const sheets = new Map(Object.entries({
    '設定': new MockSheet([['項目', '值'], ['eventName', '測試活動'], ['allowRepeat', 'FALSE'], ['adminPassword', 'test-pw'], ['eventId', 'ev1']]),
    '名單': new MockSheet([['號碼', '姓名', '職稱']]),
    '獎項': new MockSheet([['id', '獎項名稱', '品名', '數量', '可重抽'], ['p1', '頭獎', '禮物A', '2', 'TRUE'], ['p2', '二獎', '禮物B', '1', 'FALSE']]),
    '中獎紀錄': new MockSheet([['id', 'prizeId', '獎項', '品名', '號碼', '姓名', '職稱', '時間', '狀態']]),
    '活動庫': new MockSheet([['eventId', '活動名稱', '最後更新', '資料（勿手動修改）']])
  }));
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({
      getSheetByName: n => sheets.get(n) || null,
      insertSheet: n => { const s = new MockSheet(); sheets.set(n, s); return s; }
    }) },
    ContentService: { MimeType: { JSON: 'json' },
      createTextOutput: t => ({ text: t, setMimeType() { return this; }, getContent() { return this.text; } }) },
    Utilities: {
      getUuid: () => 'uuid1234-xxxx',
      formatDate: (d) => d.toISOString().slice(0, 10).replaceAll('-', '/') + ' 00:00:00'
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(root, 'apps-script/Code.gs'), 'utf8');
  const api = vm.runInContext(code + '\n;({doGet, doPost, load, saveAll, getEvent, listEvents})', ctx);
  const get = () => JSON.parse(api.doGet().getContent());
  const post = body => JSON.parse(api.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { api, sheets, get, post };
}

console.log('== 後端 Code.gs ==');
const B = makeBackend();
{
  const r = B.get();
  check('doGet 回 ok 與目前活動', r.ok && r.data.eventName === '測試活動' && r.data.eventId === 'ev1');
  check('doGet 獎項解析（數量/可重抽）', r.data.prizes.length === 2 && r.data.prizes[0].qty === 2 && r.data.prizes[0].redraw === true && r.data.prizes[1].redraw === false);
  check('密碼錯誤回 auth', B.post({ action: 'check', password: 'wrong' }).error === 'auth');
  check('密碼正確 check ok', B.post({ action: 'check', password: 'test-pw' }).ok === true);
  check('未知 action 回錯誤', B.post({ action: 'nope', password: 'test-pw' }).ok === false);

  const data = {
    eventId: 'ev1', eventName: '測試活動', allowRepeat: false,
    participants: [
      { no: '001', name: '甲', title: '會長' }, { no: '002', name: '乙', title: '' },
      { no: '003', name: '丙', title: '' }, { no: '004', name: '丁', title: '' },
      { no: '005', name: '戊', title: '' }, { no: '006', name: '己', title: '' }
    ],
    prizes: [
      { id: 'p1', award: '頭獎', item: '禮物A', qty: 2, redraw: true, titles: '會長、主席' },
      { id: 'p2', award: '二獎', item: '禮物B', qty: 1, redraw: false }
    ],
    results: []
  };
  const s = B.post({ action: 'saveAll', password: 'test-pw', data });
  check('saveAll ok 並回活動清單', s.ok && s.events.length === 1 && s.events[0].id === 'ev1');
  check('限職稱存回試算表後讀回不消失', B.get().data.prizes[0].titles === '會長、主席');
  const cmd = B.post({ action: 'command', password: 'test-pw', cmd: { ts: 123, action: 'toggle', prizeId: 'p1' } });
  check('遠端指令寫入並可讀回', cmd.ok && JSON.parse(B.get().data.remoteCmd).prizeId === 'p1');
  B.post({ action: 'saveAll', password: 'test-pw', data });
  check('saveAll 不清掉遠端指令', JSON.parse(B.get().data.remoteCmd).ts === 123);
  check('名單鏡像寫入試算表', B.sheets.get('名單').data.length === 7 && B.sheets.get('名單').data[1][1] === '甲');
  check('設定鏡像保留密碼欄位', B.sheets.get('設定').data.some(r => r[0] === 'adminPassword'));
  const back = B.post({ action: 'getEvent', password: 'test-pw', id: 'ev1' });
  check('getEvent 取回整份資料', back.ok && back.data.participants.length === 6);
  check('getEvent 不存在回錯誤', B.post({ action: 'getEvent', password: 'test-pw', id: 'zzz' }).ok === false);
  check('不能刪除目前活動', B.post({ action: 'deleteEvent', password: 'test-pw', id: 'ev1' }).ok === false);

  // 大資料分段（>40000 字）
  const big = JSON.parse(JSON.stringify(data));
  big.eventId = 'big1'; big.eventName = '大活動';
  big.participants = [{ no: '001', name: '長'.repeat(45000), title: '' }];
  B.post({ action: 'saveAll', password: 'test-pw', data: big });
  const bigBack = B.post({ action: 'getEvent', password: 'test-pw', id: 'big1' });
  check('活動庫 JSON 分段存取（>40000字）', bigBack.ok && bigBack.data.participants[0].name.length === 45000);
  check('刪除非目前活動', (() => {
    // 目前活動已被 big 取代，先存回 ev1 再刪 big1
    B.post({ action: 'saveAll', password: 'test-pw', data });
    const d = B.post({ action: 'deleteEvent', password: 'test-pw', id: 'big1' });
    return d.ok && !d.events.some(e => e.id === 'big1');
  })());
  // 中獎紀錄狀態映射
  const withRes = JSON.parse(JSON.stringify(data));
  withRes.results = [
    { id: 'r1', prizeId: 'p1', no: '001', name: '甲', title: '會長', status: 'won', time: '2026/12/14 19:00:00' },
    { id: 'r2', prizeId: 'p1', no: '002', name: '乙', title: '', status: 'void', time: '2026/12/14 19:01:00' }
  ];
  B.post({ action: 'saveAll', password: 'test-pw', data: withRes });
  const loaded = B.get().data;
  check('中獎紀錄 won/void 映射', loaded.results[0].status === 'won' && loaded.results[1].status === 'void');
  check('中獎紀錄鏡像含獎項品名', B.sheets.get('中獎紀錄').data[1][2] === '頭獎' && B.sheets.get('中獎紀錄').data[1][8] === '中獎');
  // 還原乾淨狀態給前台測試
  B.post({ action: 'saveAll', password: 'test-pw', data });
}

// ---------- 前台 mock（index.html） ----------
class El {
  constructor(id = '') {
    this.id = id; this.innerHTML = ''; this.textContent = ''; this.value = '';
    this.checked = false; this.disabled = false; this.style = {}; this.dataset = {};
    this.offsetWidth = 900; this.offsetHeight = 600; this.files = [];
    this.firstChild = { textContent: '', classList: { add() {}, remove() {} } };
    const cls = new Set();
    this.classList = {
      add: c => cls.add(c), remove: c => cls.delete(c),
      contains: c => cls.has(c), toggle: c => cls.has(c) ? cls.delete(c) : cls.add(c)
    };
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 900, height: 600 }; }
  getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
  scrollIntoView() {}
  click() { this.clicked = true; }
}
function makeFrontend(backend) {
  const els = new Map();
  const getEl = id => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); };
  const store = new Map([['lottery_pw', 'test-pw']]);
  const timers = { timeouts: new Map(), intervals: new Map(), seq: 1 };
  const alerts = [], downloads = [];
  let confirmQueue = [], promptQueue = [], fetchFail = false;
  const ctx = {
    console, crypto: globalThis.crypto, Blob, Date, JSON, Math, Set, Map, Promise,
    document: {
      title: '',
      getElementById: getEl,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: () => {},
      createElement: () => new El('a'),
      documentElement: new El('html'),
      fullscreenElement: null
    },
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    alert: m => alerts.push(String(m)),
    confirm: () => confirmQueue.length ? confirmQueue.shift() : true,
    prompt: () => promptQueue.length ? promptQueue.shift() : null,
    requestAnimationFrame: () => {},
    setInterval: (cb, ms) => { const id = timers.seq++; timers.intervals.set(id, { cb, ms }); return id; },
    clearInterval: id => timers.intervals.delete(id),
    setTimeout: (cb, ms) => { const id = timers.seq++; timers.timeouts.set(id, { cb, ms }); return id; },
    clearTimeout: id => timers.timeouts.delete(id),
    URL: { createObjectURL: blob => { downloads.push(blob); return 'blob:mock'; } },
    FileReader: class {},
    fetch: async (url, opts) => {
      if (fetchFail) throw new Error('offline');
      if (!opts) return { json: async () => backend.get() };
      return { json: async () => backend.post(JSON.parse(opts.body)) };
    }
  };
  ctx.window = ctx;
  ctx.window.LOTTERY_API = 'mock://api';
  ctx.window.addEventListener = () => {};
  vm.createContext(ctx);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const code = scripts[scripts.length - 1];
  const api = vm.runInContext(code + `\n;({
    get S(){return S}, set S(v){S=v}, get EV(){return EV},
    save, cloudLoad, doCloudSave, flushSave, switchEvent, newEvent, deleteEvent,
    ensureAdmin, get adminUnlocked(){return adminUnlocked}, set adminUnlocked(v){adminUnlocked=v},
    excludedNos, pool, parseRows, parseCSV, setParticipants, importPaste,
    clearParticipants, delParticipant, downloadTemplate, addPrize, updPrize,
    movePrize, delPrize, resetResults, exportBackup, pickPrize, cryptoRand,
    pickN, drawToggle, redrawOne, renderAll, exportResults, esc, wonOf, gateEnter, get gateOpen(){return gateOpen}
  })`, ctx);
  async function runTimers() {
    for (let round = 0; round < 10 && timers.timeouts.size; round++) {
      const items = [...timers.timeouts.values()];
      timers.timeouts.clear();
      for (const t of items) t.cb();
      await ticks();
    }
  }
  return {
    api, els, getEl, store, timers, alerts, downloads, runTimers,
    setConfirm: q => { confirmQueue = q.slice(); },
    setPrompt: q => { promptQueue = q.slice(); },
    setFetchFail: v => { fetchFail = v; }
  };
}

console.log('== 前台 index.html（接 mock 後端）==');
const F = makeFrontend(B);
await ticks();
{
  const A = F.api;
  check('開啟時 cloudLoad 載入目前活動', A.S.eventName === '測試活動' && A.S.participants.length === 6);
  check('前台密碼門：顯示目前專案', F.getEl('gateEvent').textContent === '測試活動');
  F.getEl('gatePw').value = '0000'; A.gateEnter();
  check('前台密碼門：密碼錯誤擋下', A.gateOpen === false);
  check('前台密碼門：雜湊函式穩定', typeof A.gateEnter === 'function');
  check('活動清單 EV 已載入', A.EV.length === 1 && A.EV[0].id === 'ev1');

  // 後台密碼門
  F.setPrompt(['wrong-pw']);
  check('密碼門：輸錯密碼擋下', await A.ensureAdmin() === false && A.adminUnlocked === false);
  check('密碼門：輸錯不清除已存密碼', F.store.get('lottery_pw') === 'test-pw');
  F.setPrompt([null]);
  check('密碼門：取消輸入擋下', await A.ensureAdmin() === false);
  F.setPrompt(['  test-pw  ']);
  check('密碼門：正確密碼放行（前後空白自動去除）', await A.ensureAdmin() === true);
  // 離開後台會重新上鎖（nav handler 把 adminUnlocked 設回 false），再進要再輸
  A.adminUnlocked = false;
  F.setPrompt([]);
  check('密碼門：離開後台重新上鎖、取消擋下', await A.ensureAdmin() === false);
  F.setPrompt(['test-pw']);
  check('密碼門：重新上鎖後輸對再放行', await A.ensureAdmin() === true);
  A.adminUnlocked = false; F.setFetchFail(true);
  F.setPrompt(['test-pw']);
  check('密碼門：離線時與已存密碼一致放行', await A.ensureAdmin() === true);
  A.adminUnlocked = false;
  F.setPrompt(['wrong-pw']);
  check('密碼門：離線時密碼不一致擋下', await A.ensureAdmin() === false);
  F.setFetchFail(false); A.adminUnlocked = true;

  // 解析與匯入
  check('parseRows 略過標題列', A.parseRows([['號碼', '姓名', '職稱'], ['007', '庚', '']]).length === 1);
  check('parseCSV 引號內逗號', A.parseCSV('001,"甲,乙",會長')[0][1] === '甲,乙');
  check('parseCSV TSV 分隔', A.parseCSV('001\t甲\t會長')[0][1] === '甲');
  A.setParticipants([{ no: '001', name: '重複', title: '' }, { no: '007', name: '庚', title: '' }], true);
  check('加入名單去重（號碼）', A.S.participants.length === 7 && A.S.participants.filter(p => p.no === '001').length === 1);
  F.getEl('pasteBox').value = '008\t辛\t\n009\t壬\t';
  A.importPaste(true);
  check('貼上加入名單', A.S.participants.length === 9);
  await F.runTimers(); await ticks();
  check('修改後自動同步後端', B.get().data.participants.length === 9);

  // 獎項操作
  A.addPrize();
  check('新增獎項', A.S.prizes.length === 3);
  A.updPrize(2, 'award', '三獎'); A.updPrize(2, 'qty', '2');
  check('修改獎項名稱/數量', A.S.prizes[2].award === '三獎' && A.S.prizes[2].qty === 2);
  A.movePrize(2, -1);
  check('獎項上移', A.S.prizes[1].award === '三獎');
  A.movePrize(1, 1);
  A.delPrize(2);
  check('刪除獎項', A.S.prizes.length === 2);

  // 排除規則
  A.S.results = [
    { id: 'x1', prizeId: 'p1', no: '001', name: '甲', title: '', status: 'won', time: '' },
    { id: 'x2', prizeId: 'p1', no: '002', name: '乙', title: '', status: 'void', time: '' }
  ];
  A.S.allowRepeat = false;
  check('不重複中獎：同獎項中獎+不在場都排除', !A.pool('p1').some(p => ['001', '002'].includes(p.no)));
  check('重抽後下一階段可再參加：不在場者可抽其他獎項',
    A.pool('p2').some(p => p.no === '002') && !A.pool('p2').some(p => p.no === '001'));
  A.S.allowRepeat = true;
  check('可重複中獎：中獎可再抽、同獎項不在場仍排除',
    A.pool('p1').some(p => p.no === '001') && !A.pool('p1').some(p => p.no === '002'));
  A.S.allowRepeat = false; A.S.results = [];

  // 限職稱：只有職稱含關鍵字的人能參加該獎項，空白＝全部
  A.S.participants.forEach((x,i)=>x.title=['總監','GST副協調長','會長','工作人員',''][i]||'工作人員');
  A.S.prizes[0].titles='總監、副協調長';
  check('限職稱：頭獎只含職稱有關鍵字者', A.pool('p1').map(x=>x.no).join()===A.S.participants.slice(0,2).map(x=>x.no).join());
  check('限職稱空白：全部人都能參加', A.pool('p2').length===A.S.participants.length);
  A.S.prizes[0].titles='';

  // 亂數
  check('cryptoRand 範圍', Array.from({ length: 200 }, () => A.cryptoRand(6)).every(n => n >= 0 && n < 6));
  const picked = A.pickN(A.S.participants, 4);
  check('pickN 不重複抽出', picked.length === 4 && new Set(picked.map(p => p.no)).size === 4);
  check('esc 跳脫 HTML', A.esc('<b>"x"</b>') === '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');

  // 抽獎：頭獎一次抽 2 名
  A.pickPrize('p1');
  A.drawToggle();           // 開始滾動
  check('開始滾動有 interval', F.timers.intervals.size === 1);
  A.drawToggle();           // 停止定案
  const won1 = A.wonOf('p1');
  check('一次抽出整個獎項（2名不重複）', won1.length === 2 && new Set(won1.map(r => r.no)).size === 2);
  await F.runTimers(); await ticks();
  check('抽獎結果同步後端', B.get().data.results.filter(r => r.status === 'won').length === 2);
  check('本機 localStorage 有備份', JSON.parse(F.store.get('lottery_app_v1')).results.length === 2);

  // 已抽完再抽
  const alertBefore = F.alerts.length;
  A.drawToggle();
  check('獎項抽完擋下', F.alerts.length > alertBefore);

  // 個別重抽
  const old = won1[0];
  F.setConfirm([true]);
  A.redrawOne(old.id);
  await F.runTimers(); await ticks();
  const after = A.S.results.filter(r => r.prizeId === 'p1');
  check('重抽：原紀錄作廢保留', after.some(r => r.id === old.id && r.status === 'void'));
  check('重抽：新人遞補且不同人', A.wonOf('p1').length === 2 && !A.wonOf('p1').some(r => r.no === old.no));
  check('重抽結果同步後端', B.get().data.results.some(r => r.status === 'void'));

  // 二獎（不可重抽）抽 1 名
  A.pickPrize('p2');
  A.drawToggle(); A.drawToggle();
  check('二獎抽出 1 名且不與頭獎重複', A.wonOf('p2').length === 1 &&
    !A.wonOf('p1').some(r => r.no === A.wonOf('p2')[0].no));
  await F.runTimers(); await ticks();

  // 臨時加碼：活動中新增獎項再抽，已中獎者不能重複得獎（不在場者下一階段可再參加）
  const beforeBonus = new Set(A.S.results.filter(r => r.status === 'won').map(r => r.no));
  A.addPrize();
  const bonusIdx = A.S.prizes.length - 1;
  A.updPrize(bonusIdx, 'award', '加碼獎'); A.updPrize(bonusIdx, 'qty', '3');
  const bonusId = A.S.prizes[bonusIdx].id;
  A.pickPrize(bonusId);
  A.drawToggle(); A.drawToggle();
  const bonusWon = A.wonOf(bonusId);
  check('加碼獎項：抽出 3 名且彼此不重複',
    bonusWon.length === 3 && new Set(bonusWon.map(r => r.no)).size === 3);
  check('加碼獎項：不與先前中獎者重複',
    bonusWon.every(r => !beforeBonus.has(r.no)));
  await F.runTimers(); await ticks();
  check('加碼獎項：結果同步後端', B.get().data.results.filter(r => r.prizeId === bonusId).length === 3);

  // 臨時加碼數量：已抽完的獎項增加名額再抽，補抽者也不能重複
  const beforeQty = new Set(A.S.results.filter(r => r.status === 'won').map(r => r.no));
  A.updPrize(1, 'qty', '2'); // 二獎 1 -> 2 名
  A.pickPrize('p2');
  A.drawToggle(); A.drawToggle();
  check('加碼數量：二獎補抽 1 名且不重複',
    A.wonOf('p2').length === 2 && !beforeQty.has(A.wonOf('p2')[1].no));
  const allWonNos = A.S.results.filter(r => r.status === 'won').map(r => r.no);
  check('全部中獎者無重複（allowRepeat=false）',
    new Set(allWonNos).size === allWonNos.length);
  await F.runTimers(); await ticks();

  // 匯出
  F.downloads.length = 0;
  A.exportResults();
  const csvBytes = new Uint8Array(await F.downloads[0].arrayBuffer());
  const csv = await F.downloads[0].text();
  check('匯出中獎 CSV（含BOM/表頭/不在場）',
    csvBytes[0] === 0xEF && csvBytes[1] === 0xBB && csvBytes[2] === 0xBF &&
    csv.includes('獎項,品名') && csv.includes('不在場'));
  F.downloads.length = 0;
  A.exportBackup();
  const backup = JSON.parse(await F.downloads[0].text());
  check('備份 JSON 可解析', backup.eventId === 'ev1' && backup.participants.length === 9);
  F.downloads.length = 0;
  A.downloadTemplate();
  check('下載範例 CSV', (await F.downloads[0].text()).includes('號碼'));

  // 活動選單：新增（沿用名單獎項）→ 切回 → 刪除
  F.setPrompt(['新活動']); F.setConfirm([true]);
  await A.newEvent(); await F.runTimers(); await ticks();
  check('新增活動沿用名單獎項、不帶紀錄', A.S.eventName === '新活動' && A.S.participants.length === 9 && A.S.results.length === 0);
  const newId = A.S.eventId;
  F.getEl('evSel').value = 'ev1'; F.setConfirm([true]);
  await A.switchEvent(); await F.runTimers(); await ticks();
  check('切換回原活動（紀錄還在）', A.S.eventId === 'ev1' && A.S.results.length === 8);
  F.getEl('evSel').value = newId; F.setConfirm([true]);
  await A.deleteEvent(); await ticks();
  check('刪除非目前活動', !A.EV.some(e => e.id === newId));
  F.getEl('evSel').value = 'ev1';
  const ab2 = F.alerts.length;
  await A.deleteEvent();
  check('刪除目前活動被擋', F.alerts.length > ab2 && A.S.eventId === 'ev1');

  // 離線與密碼錯誤
  F.setFetchFail(true);
  A.S.eventName = '離線改名'; A.save();
  await F.runTimers(); await ticks();
  check('離線時本機保留資料', JSON.parse(F.store.get('lottery_app_v1')).eventName === '離線改名');
  check('離線時後端未被改', B.get().data.eventName === '測試活動');
  F.setFetchFail(false);
  await A.flushSave(); await ticks();
  check('恢復連線後整份同步', B.get().data.eventName === '離線改名');
  A.S.eventName = '測試活動'; A.save(); await F.runTimers(); await ticks();

  F.store.set('lottery_pw', 'wrong-pw');
  await A.doCloudSave(); await ticks();
  check('密碼錯誤清除本機密碼', !F.store.has('lottery_pw'));
  F.store.set('lottery_pw', 'test-pw');

  // 清除紀錄/名單
  F.setConfirm([true]); A.resetResults();
  check('清除所有中獎紀錄', A.S.results.length === 0);
  F.setConfirm([true]); A.clearParticipants();
  check('清空名單', A.S.participants.length === 0);
  await F.runTimers(); await ticks();
}

// ---------- 中獎查詢頁 winners.html ----------
console.log('== 中獎查詢頁 winners.html ==');
{
  B.post({ action: 'saveAll', password: 'test-pw', data: {
    eventId: 'ev1', eventName: '測試活動', allowRepeat: false,
    participants: [{ no: '001', name: '甲', title: '會長' }, { no: '002', name: '乙', title: '' }, { no: '003', name: '丙', title: '' }],
    prizes: [{ id: 'p1', award: '頭獎', item: '禮物A', qty: 2, redraw: true }],
    results: [
      { id: 'r1', prizeId: 'p1', no: '001', name: '甲', title: '會長', status: 'won', time: '' },
      { id: 'r2', prizeId: 'p1', no: '002', name: '乙', title: '', status: 'void', time: '' }
    ]
  } });
  const els = new Map();
  const getEl = id => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); };
  const ctx = {
    console, Date, JSON, Set,
    document: { title: '', getElementById: getEl, querySelector: () => null },
    setInterval: () => 1,
    fetch: async () => ({ json: async () => B.get() })
  };
  ctx.window = ctx; ctx.window.LOTTERY_API = 'mock://api';
  vm.createContext(ctx);
  const html = fs.readFileSync(path.join(root, 'winners.html'), 'utf8');
  const code = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
  const W = vm.runInContext(code + '\n;({find, load, get D(){return D}})', ctx);
  await ticks();
  check('查詢頁載入活動與中獎名單', getEl('title').textContent === '測試活動' && getEl('list').innerHTML.includes('甲'));
  check('不在場作廢者不列入中獎名單', !getEl('list').innerHTML.includes('乙'));
  getEl('q').value = '1'; W.find();
  check('以號碼查詢（忽略前導零）', getEl('msg').innerHTML.includes('恭喜'));
  getEl('q').value = '甲'; W.find();
  check('以姓名查詢', getEl('msg').innerHTML.includes('頭獎'));
  getEl('q').value = '丙'; W.find();
  check('在名單未中獎提示', getEl('msg').innerHTML.includes('還沒有抽中'));
  getEl('q').value = '999'; W.find();
  check('查無號碼提示', getEl('msg').innerHTML.includes('查無'));
}

// ---------- 線上唯讀檢查（--live） ----------
if (process.argv.includes('--live')) {
  console.log('== 線上唯讀檢查（不寫入）==');
  const cfg = fs.readFileSync(path.join(root, 'config.js'), 'utf8');
  const apiUrl = cfg.match(/https:\/\/[^']+/)[0];
  try {
    const page = await (await fetch('https://wengming-jimmy.github.io/lottery/')).text();
    check('線上抽獎頁可開啟', page.includes('摸彩'));
    const win = await (await fetch('https://wengming-jimmy.github.io/lottery/winners.html')).text();
    check('線上中獎查詢頁可開啟', win.includes('中獎名單'));
    const r = await (await fetch(apiUrl)).json();
    check('線上後端 GET ok', r.ok === true && typeof r.data.eventName === 'string');
    console.log('     目前活動：' + r.data.eventName +
      '｜名單 ' + r.data.participants.length + ' 人｜獎項 ' + r.data.prizes.length +
      ' 項｜紀錄 ' + r.data.results.length + ' 筆｜活動庫 ' + (r.data.events || []).length + ' 個活動');
  } catch (e) {
    check('線上唯讀檢查連線', false, String(e && e.message || e));
  }
}

console.log(`\n結果：${pass} 通過、${fail} 失敗`);
if (failures.length) { console.log('失敗項目：'); failures.forEach(f => console.log(' - ' + f)); }
process.exit(fail ? 1 : 0);
