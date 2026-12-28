// 摸彩程式 後端（Google Apps Script，綁定在摸彩資料庫試算表）
// 版控備份：2026-12-14 自 Apps Script 專案「摸彩程式後端」（300a2.office@gmail.com）
// 唯讀擷取，僅整理縮排，邏輯與線上版相同。修改後須貼回編輯器並部署新版本才生效。
const T = {settings: '設定', people: '名單', prizes: '獎項', results: '中獎紀錄', lib: '活動庫'};

function ss() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sh(n) { return ss().getSheetByName(n); }
function rows(n) {
  const s = sh(n);
  const v = s.getDataRange().getDisplayValues();
  v.shift();
  return v.filter(r => r.some(c => c !== ''));
}
function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}
function settings() {
  const o = {};
  rows(T.settings).forEach(r => o[r[0]] = r[1]);
  return o;
}

function load() {
  const st = settings();
  return {
    eventId: st.eventId || '',
    eventName: st.eventName || '摸彩活動',
    allowRepeat: String(st.allowRepeat).toUpperCase() === 'TRUE',
    participants: rows(T.people).map(r => ({no: r[0], name: r[1], title: r[2]})),
    prizes: rows(T.prizes).map(r => ({
      id: r[0], award: r[1], item: r[2],
      qty: Number(r[3]) || 1,
      redraw: String(r[4]).toUpperCase() !== 'FALSE',
      titles: r[5] || ''
    })),
    results: rows(T.results).map(r => ({
      id: r[0], prizeId: r[1], no: r[4], name: r[5], title: r[6], time: r[7],
      status: r[8] === '不在場' ? 'void' : 'won'
    })),
    remoteCmd: st.remoteCmd || '',
    events: listEvents()
  };
}

function write(n, header, data) {
  const s = sh(n);
  s.clearContents();
  const all = [header].concat(data);
  const rg = s.getRange(1, 1, all.length, header.length);
  rg.setNumberFormat('@');
  rg.setValues(all);
}

function saveAll(d) {
  delete d.events;
  if (!d.eventId) d.eventId = Utilities.getUuid().slice(0, 8);
  const st = settings();
  write(T.settings, ['項目', '值'], [
    ['eventName', d.eventName],
    ['allowRepeat', d.allowRepeat ? 'TRUE' : 'FALSE'],
    ['adminPassword', st.adminPassword],
    ['eventId', d.eventId],
    ['remoteCmd', st.remoteCmd || '']
  ]);
  write(T.people, ['號碼', '姓名', '職稱'],
    d.participants.map(p => [p.no, p.name, p.title]));
  write(T.prizes, ['id', '獎項名稱', '品名', '數量', '可重抽', '限職稱'],
    d.prizes.map(p => [p.id, p.award, p.item, String(p.qty), p.redraw ? 'TRUE' : 'FALSE', p.titles || '']));
  const pz = {};
  d.prizes.forEach(p => pz[p.id] = p);
  write(T.results, ['id', 'prizeId', '獎項', '品名', '號碼', '姓名', '職稱', '時間', '狀態'],
    d.results.map(r => [
      r.id, r.prizeId,
      (pz[r.prizeId] || {}).award || '', (pz[r.prizeId] || {}).item || '',
      r.no, r.name, r.title, r.time,
      r.status === 'void' ? '不在場' : '中獎'
    ]));
  putEvent(d);
}

// ===== 活動庫：每個活動一列，資料 JSON 分段存在 D 欄之後 =====
function lib() {
  let s = sh(T.lib);
  if (!s) {
    s = ss().insertSheet(T.lib);
    s.getRange(1, 1, 1, 4).setValues([['eventId', '活動名稱', '最後更新', '資料（勿手動修改）']]);
  }
  return s;
}
function libFind(s, id) {
  const v = s.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][0]) === String(id)) return {row: i + 1, vals: v[i]};
  }
  return null;
}
function listEvents() {
  const s = lib();
  const v = s.getDataRange().getDisplayValues();
  v.shift();
  return v.filter(r => r[0])
    .map(r => ({id: r[0], name: r[1], time: r[2]}))
    .sort((a, b) => a.time < b.time ? 1 : -1);
}
function putEvent(d) {
  const s = lib();
  const json = JSON.stringify(d);
  const chunks = [];
  for (let i = 0; i < json.length; i += 40000) chunks.push('~' + json.slice(i, i + 40000));
  const vals = [
    String(d.eventId), d.eventName,
    Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss')
  ].concat(chunks);
  const f = libFind(s, d.eventId);
  const row = f ? f.row : s.getLastRow() + 1;
  if (s.getMaxColumns() < vals.length) {
    s.insertColumnsAfter(s.getMaxColumns(), vals.length - s.getMaxColumns());
  }
  s.getRange(row, 1, 1, s.getMaxColumns()).clearContent();
  const rg = s.getRange(row, 1, 1, vals.length);
  rg.setNumberFormat('@');
  rg.setValues([vals]);
}
function getEvent(id) {
  const f = libFind(lib(), id);
  if (!f) return null;
  return JSON.parse(
    f.vals.slice(3).map(String).filter(x => x).map(x => x.replace(/^~/, '')).join('')
  );
}
function delEvent(id) {
  const s = lib();
  const f = libFind(s, id);
  if (f) s.deleteRow(f.row);
}

function doGet() { return out({ok: true, data: load()}); }

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const b = JSON.parse(e.postData.contents);
    if (String(b.password) !== String(settings().adminPassword)) {
      return out({ok: false, error: 'auth'});
    }
    if (b.action === 'check') return out({ok: true});
    if (b.action === 'command') {
      const st = settings();
      write(T.settings, ['項目', '值'], [
        ['eventName', st.eventName || '摸彩活動'],
        ['allowRepeat', st.allowRepeat || 'FALSE'],
        ['adminPassword', st.adminPassword],
        ['eventId', st.eventId || ''],
        ['remoteCmd', JSON.stringify(b.cmd || {})]
      ]);
      return out({ok: true});
    }
    if (b.action === 'saveAll') { saveAll(b.data); return out({ok: true, events: listEvents()}); }
    if (b.action === 'getEvent') {
      const d = getEvent(b.id);
      return d ? out({ok: true, data: d}) : out({ok: false, error: '找不到這個活動'});
    }
    if (b.action === 'deleteEvent') {
      if (String(b.id) === String(settings().eventId)) {
        return out({ok: false, error: '不能刪除目前的活動'});
      }
      delEvent(b.id);
      return out({ok: true, events: listEvents()});
    }
    return out({ok: false, error: 'unknown action'});
  } catch (err) {
    return out({ok: false, error: String(err)});
  } finally {
    lock.releaseLock();
  }
}
