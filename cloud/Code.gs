/** Google Apps Script collector for VL3 (bound or standalone). Deploy as owner, accessible to anyone.
 * Teacher reads require a private password; students can only write their own IDs.
 * No endpoint can list records without the password. Never expose Script Properties.
 */
const MODULE = 'VL_BIO_PHOTOTROPISM';
const TEACHER = 'tzechingchan0605@gmail.com';
const SHEET = 'VL3雲端紀錄';
const GRADE_SHEET = 'VL3評分同步';
const REFLECTION_REQUESTS = 'VL3待核對反思';
const CHUNK = 40000;
const MAX_CHUNKS = 24;

function setupCollector() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== TEACHER) throw Error('請以 tzechingchan0605@gmail.com 執行設定');
  const properties = PropertiesService.getScriptProperties();
  let source = String(properties.getProperty('SPREADSHEET_ID') || '').trim();
  if (!source) {
    // A bound script may supply its sheet. Standalone projects use a private property.
    let active = null;
    try {active = SpreadsheetApp.getActiveSpreadsheet();} catch (error) {}
    if (active) source = active.getId();
  }
  if (!source) throw Error('請在 Project Settings → Script Properties 加入 SPREADSHEET_ID，值可填 Google Sheet 完整網址，再按 Run 執行 setupCollector');
  const match = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)(?:[/?#]|$)/.exec(source);
  const bookId = match ? match[1] : source;
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(bookId)) throw Error('SPREADSHEET_ID 無效，請填 Google Sheet 完整網址或試算表 ID');
  const password = properties.getProperty('SETUP_TEACHER_PASSWORD');
  let passwordHash = properties.getProperty('TEACHER_PASSWORD_HASH');
  if (password !== null) {
    if (typeof password !== 'string' || password.length < 12) throw Error('SETUP_TEACHER_PASSWORD 須至少 12 字元；請使用獨立密碼，勿使用 Google 帳戶密碼');
    passwordHash = digest(password);
  } else if (!/^[0-9a-f]{64}$/.test(passwordHash || '')) {
    throw Error('請在 Project Settings → Script Properties 加入 SETUP_TEACHER_PASSWORD，值為至少 12 字元的獨立教師密碼，再執行 setupCollector');
  }
  const book = SpreadsheetApp.openById(bookId);
  const sheet = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
  if (sheet.getMaxColumns() < MAX_CHUNKS + 4) sheet.insertColumnsAfter(sheet.getMaxColumns(), MAX_CHUNKS + 4 - sheet.getMaxColumns());
  if (!sheet.getLastRow()) sheet.appendRow(['探究識別碼', '寫入權限雜湊', '版本時間', '分段數', ...Array.from({length: MAX_CHUNKS}, (_, i) => '原始紀錄分段' + (i + 1))]);
  // Keep existing working configuration until the new sheet is ready. No UI APIs.
  properties.setProperties({SPREADSHEET_ID: bookId, TEACHER_PASSWORD_HASH: passwordHash});
  if (password !== null) properties.deleteProperty('SETUP_TEACHER_PASSWORD');
  const message = '設定完成：已連結試算表並建立／保留 VL3雲端紀錄。請返回實驗室按重試同步。';
  Logger.log(message);
  return {ok: true, message};
}
function digest(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}
function equalHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let result = 0; for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
function requireTeacherAuth_(data, properties) {
  const reject = (code, message) => {const error = Error(message); error.code = code; throw error;};
  const storedHash = properties.getProperty('TEACHER_PASSWORD_HASH');
  if (!/^[0-9a-f]{64}$/.test(storedHash || '')) reject('TEACHER_PASSWORD_NOT_CONFIGURED', '此收集端尚未完成教師密碼設定；請在此 Apps Script 專案設定 SETUP_TEACHER_PASSWORD，再執行 setupCollector。');
  if (data.teacherEmail !== TEACHER || typeof data.password !== 'string' || !data.password.length) reject('TEACHER_AUTH_FAILED', '教師登入未通過驗證；請使用指定教師帳戶及此收集端的獨立教師密碼。');
  if (equalHash(digest(data.password), storedHash)) return;
  // A temporary property does not change authentication until the owner runs setup.
  // Never apply a pending password through a public request.
  if (properties.getProperty('SETUP_TEACHER_PASSWORD') != null) reject('TEACHER_PASSWORD_SETUP_PENDING', '此收集端有尚未套用的教師密碼設定；請在此 Apps Script 專案執行 setupCollector。');
  reject('TEACHER_AUTH_FAILED', '教師登入未通過驗證；此部署的密碼設定可能與你預期不同。請在同一 Apps Script 專案重新設定獨立教師密碼。');
}
function output(value) {return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);}
function doGet(event) {
  if (event?.parameter?.view === 'bridge') return bridgePage_(event.parameter);
  return output({ok: true, service: 'VL3集中紀錄', version: 5});
}
// The embedded page uses Google's own RPC transport instead of cross-origin fetch.
function bridgePage_(parameters) {
  if (!/^[0-9a-f-]{36}$/i.test(parameters.channel || '') || !/^https?:\/\/[^\/\s?#]+$/.test(parameters.parentOrigin || '')) throw Error('連線參數無效');
  const safe = value => JSON.stringify(value).replace(/</g, '\\u003c');
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
    const channel = ${safe(parameters.channel)}, parentOrigin = ${safe(parameters.parentOrigin)};
    const topWindow = window.top;
    function announce() {topWindow.postMessage({type:'vl3-ready',channel},parentOrigin);}
    const readyTimer = setInterval(announce,500);
    window.addEventListener('message',function(event) {
      if(event.source !== topWindow || event.origin !== parentOrigin || !event.data || event.data.channel !== channel) return;
      const message=event.data;
      if(message.type==='vl3-connected') {clearInterval(readyTimer);return;}
      if(message.type!=='vl3-request' || typeof message.id!=='string') return;
      const respond=reply=>topWindow.postMessage(Object.assign({type:'vl3-response',channel,id:message.id},reply),parentOrigin);
      google.script.run.withSuccessHandler(result=>respond({result}))
        .withFailureHandler(error=>respond({error:error.message||'雲端執行失敗'})).collectorBridge(message.payload);
    });
    announce();
  </script></body></html>`;
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function collectorBridge(data) {
  return JSON.parse(doPost({postData:{contents:JSON.stringify(data)}}).getContent());
}
function doPost(event) {
  let lock, action;
  try {
    const raw = event?.postData?.contents;
    if (!raw || raw.length > 1000000) throw Error('請求過大或沒有內容');
    const data = JSON.parse(raw), properties = PropertiesService.getScriptProperties();
    action = data.action;
    const bookId = properties.getProperty('SPREADSHEET_ID');
    if (!bookId) throw Error('教師尚未完成收集端設定');
    const teacherActions = ['list', 'importGrades', 'listReflectionRequests', 'applyReflectionRequest'];
    if (![...teacherActions, 'save', 'startReflection', 'submitReflection', 'saveReflectionRequest'].includes(action)) throw Error('不支援的操作');
    if (teacherActions.includes(action)) requireTeacherAuth_(data, properties);
    const book = SpreadsheetApp.openById(bookId), sheet = book.getSheetByName(SHEET);
    if (!sheet) throw Error('找不到收集工作表');
    lock = LockService.getScriptLock(); lock.waitLock(20000);
    if (data.action === 'importGrades') return output(importGrades_(book, sheet, data.entries));
    if (data.action === 'startReflection') return output(startReflection_(book, sheet, data));
    if (data.action === 'submitReflection') return output(submitReflection_(book, sheet, data));
    if (data.action === 'saveReflectionRequest') return output(saveReflectionRequest_(book, data));
    if (data.action === 'listReflectionRequests') return output(listReflectionRequests_(book, sheet));
    if (data.action === 'applyReflectionRequest') return output(applyReflectionRequest_(book, sheet, data));
    if (data.action === 'list') {
      const cursor = data.cursor ?? 0;
      if (!Number.isInteger(cursor) || cursor < 0) throw Error('分頁位置無效');
      const total = Math.max(0, sheet.getLastRow() - 1), count = Math.min(5, Math.max(0, total - cursor));
      const rows = count ? sheet.getRange(cursor + 2, 1, count, MAX_CHUNKS + 4).getValues() : [];
      const grades = readGrades_(book);
      const records = rows.map(row => {
        const record = readRecord_(row);
        delete record.grade;
        if (grades.has(record.id)) record.grade = grades.get(record.id);
        return record;
      });
      return output({ok: true, records, nextCursor: cursor + count < total ? cursor + count : null});
    }
    const r = data.record;
    if (!r || r.moduleId !== MODULE || typeof r.id !== 'string' || (!r.id.length || r.id.length > 200 || /[\u0000-\u001f]/.test(r.id)) || !r.profile || typeof r.profile.email !== 'string' || r.profile.email.toLowerCase() === TEACHER || r.demo === true || r.profile.mode === 'teacher-demo' || !r.profile.email.includes('@')) throw Error('不是有效的學生探究紀錄');
    if (typeof data.token !== 'string' || data.token.length < 64 || data.token.length > 128) throw Error('寫入權限無效');
    if (typeof r.savedAt !== 'string' || !Number.isFinite(Date.parse(r.savedAt))) throw Error('版本時間無效');
    delete r.grade;
    const last = sheet.getLastRow(), tokenHash = digest(data.token);
    const meta = last > 1 ? sheet.getRange(2, 1, last - 1, 3).getValues() : [];
    const index = meta.findIndex(row => row[0] === 'record:' + r.id);
    if (index >= 0 && !equalHash(meta[index][1], tokenHash)) throw Error('無權更新這份探究紀錄');
    if (index >= 0 && Date.parse(meta[index][2]) >= Date.parse(r.savedAt)) return output({ok: true, id: r.id, savedAt: meta[index][2]});
    if (index >= 0) {
      const old = readRecord_(sheet.getRange(index + 2, 1, 1, MAX_CHUNKS + 4).getValues()[0]);
      if (old.profile.email.toLowerCase() !== r.profile.email.toLowerCase()) throw Error('不能更改這份紀錄的學生身分');
      // Original answers remain original even if a client revisits the design step.
      for (const field of ['initialDesign', 'firstObservations', 'firstObservationsAt', 'firstMainAnalysis', 'finalAnswers']) {
        if (old[field] !== null && old[field] !== undefined) r[field] = old[field];
      }
      if (old.extension) {
        r.extension = r.extension || old.extension;
        for (const field of ['initialPrediction', 'firstReadings', 'firstGraph']) {
          if (old.extension[field] !== null && old.extension[field] !== undefined) r.extension[field] = old.extension[field];
        }
      }
      if (old.tipInquiry) {
        if (!r.tipInquiry || typeof r.tipInquiry !== 'object' || Array.isArray(r.tipInquiry)) r.tipInquiry = old.tipInquiry;
        for (const field of ['initialPrediction', 'firstObservations', 'firstAnalysis']) {
          if (old.tipInquiry[field] !== null && old.tipInquiry[field] !== undefined) r.tipInquiry[field] = old.tipInquiry[field];
        }
      }
      if (old.experimentVersion !== undefined) r.experimentVersion = old.experimentVersion;
      else delete r.experimentVersion;
      if (wasSubmitted_(old)) {
        for (const field of ['createdAt', 'submittedAt', 'profile', 'variables', 'assumptions', 'setup', 'observations', 'extension', 'tipInquiry']) r[field] = old[field];
        const finished = hasReflection_(old);
        if (!r.form) throw Error('探究作答不完整');
        r.form = {...old.form, reflection: finished ? old.form.reflection : r.form?.reflection ?? ''};
        if (finished) {
          r.reflectionSubmittedAt = old.reflectionSubmittedAt;
          const submitted = old.events?.find(e => e.type === 'reflection_submitted' && e.at === old.reflectionSubmittedAt);
          if (submitted && !r.events?.some(e => e.type === submitted.type && e.at === submitted.at)) {
            r.events = [...(r.events || []), submitted];
          }
        }
      }
    }
    writeRecord_(sheet, index < 0 ? last + 1 : index + 2, tokenHash, r);
    return output({ok: true, id: r.id, savedAt: r.savedAt});
  } catch (e) {
    if (['startReflection', 'submitReflection', 'saveReflectionRequest'].includes(action) && !e.code) {
      return output({ok: false, code: 'REFLECTION_UNAVAILABLE'});
    }
    return output({ok: false, error: e.message || '收集端錯誤', ...(e.code ? {code: e.code} : {})});
  } finally {if (lock && lock.hasLock()) lock.releaseLock();}
}

function writeRecord_(sheet, rowNumber, tokenHash, r) {
    const json = JSON.stringify(r), chunks = [];
    for (let i = 0; i < json.length;) {
      let end = Math.min(i + CHUNK, json.length);
      const code = json.charCodeAt(end - 1);
      if (end < json.length && code >= 0xd800 && code <= 0xdbff) end--;
      chunks.push('json:' + json.slice(i, end)); i = end;
    }
    if (chunks.length > MAX_CHUNKS) throw Error('紀錄過大，請減小裝置相片；完整本機紀錄仍會保留');
    const row = ['record:' + r.id, tokenHash, r.savedAt, chunks.length, ...chunks, ...Array(MAX_CHUNKS - chunks.length).fill('')];
    const range = sheet.getRange(rowNumber, 1, 1, row.length);
    // Every chunk has a literal json: prefix so no student text becomes a formula.
    range.setNumberFormat('@'); range.setValues([row]);
    SpreadsheetApp.flush();
}

function readRecord_(row) {
  const size = Number(row[3]);
  if (!Number.isInteger(size) || size < 1 || size > MAX_CHUNKS) throw Error('雲端紀錄分段損壞，請保留工作表並檢查');
  const chunks = row.slice(4, 4 + size);
  if (chunks.some(chunk => typeof chunk !== 'string' || !chunk.startsWith('json:'))) throw Error('雲端紀錄分段不完整');
  const record = JSON.parse(chunks.map(chunk => chunk.slice(5)).join(''));
  if (record.moduleId !== MODULE || row[0] !== 'record:' + record.id || !record.profile || typeof record.profile.email !== 'string' || record.profile.email.toLowerCase() === TEACHER || record.demo === true || record.profile.mode === 'teacher-demo') throw Error('收集表包含無效的紀錄，未提供部分全班資料');
  return record;
}

function wasSubmitted_(record) {
  return typeof record.submittedAt === 'string' && Number.isFinite(Date.parse(record.submittedAt));
}
function hasReflection_(record) {
  return wasSubmitted_(record) && Boolean(record.reflectionSubmittedAt && typeof record.form?.reflection === 'string' && record.form.reflection.trim());
}
function submittedRecords_(sheet) {
  const submitted = [], last = sheet.getLastRow();
  for (let start = 2; start <= last; start += 25) {
    const rows = sheet.getRange(start, 1, Math.min(25, last - start + 1), MAX_CHUNKS + 4).getValues();
    rows.forEach((row, offset) => {
      const record = readRecord_(row);
      if (wasSubmitted_(record)) submitted.push({record, rowNumber: start + offset, tokenHash: row[1]});
    });
  }
  return submitted;
}
function readGrades_(book) {
  const sheet = book.getSheetByName(GRADE_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return new Map();
  const grades = new Map();
  for (const [id, json] of sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues()) {
    if (typeof id !== 'string' || !id.startsWith('record:') || typeof json !== 'string' || !json.startsWith('grade:') || grades.has(id.slice(7))) {
      throw Error('評分同步工作表資料不完整，請教師核對');
    }
    const grade = JSON.parse(json.slice(6));
    if (!grade || !['graded', 'ungraded', 'pending'].includes(grade.state) || !grade.manual ||
        (grade.state === 'graded' ? !Number.isFinite(grade.score) || grade.score < 0 || grade.score > 32 : grade.score !== null)) {
      throw Error('評分同步工作表資料不完整，請教師核對');
    }
    grades.set(id.slice(7), grade);
  }
  return grades;
}
function gradeMaximums_(record) {
  const common = {initial: 2, hypothesis: 2, control: 1, setup: 2};
  if (record.experimentVersion >= 19) return {...common, submission: 4, integrated: 5};
  return {...common, evidence: 2, reflection: 2, submission: 2, growth: 2, auxin: 2, revision: 2,
    ...(record.experimentVersion >= 3 ? {tip: 2} : {})};
}
function importGrades_(book, sheet, entries) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 5000) throw Error('請提供 1 至 5000 行評分');
  const submitted = new Map(submittedRecords_(sheet).map(({record}) => [record.id, record]));
  const grades = readGrades_(book), seen = new Set();
  let imported = 0, skipped = 0, pending = 0;
  for (const entry of entries) {
    const {id, score, state, manual} = entry;
    if (typeof id !== 'string' || !id.length || id.length > 200 || seen.has(id)) throw Error('評分包含無效或重複的紀錄識別碼');
    seen.add(id);
    const record = submitted.get(id);
    if (!record) {skipped++; continue;}
    const maxima = gradeMaximums_(record), maxScore = record.experimentVersion >= 19 ? 29 : 32;
    if (!manual || typeof manual !== 'object' || Array.isArray(manual) ||
        Object.entries(manual).some(([key, value]) => !Object.prototype.hasOwnProperty.call(maxima, key) || !Number.isInteger(value) || value < 0 || value > maxima[key]) ||
        !['graded', 'ungraded', 'pending'].includes(state) ||
        (state === 'graded' ? !Number.isFinite(score) || score < 0 || score > maxScore : score !== null) ||
        (state === 'ungraded' && Object.keys(manual).length) ||
        (state === 'pending' && !Object.keys(manual).length)) {
      throw Error('評分資料或版本有誤，請核對紀錄識別碼 ' + id);
    }
    grades.set(id, {state, score, manual});
    imported++;
    if (state === 'pending') pending++;
  }
  if (imported) {
    const target = book.getSheetByName(GRADE_SHEET) || book.insertSheet(GRADE_SHEET);
    const values = [['紀錄識別碼', '同步評分'], ...Array.from(grades, ([id, grade]) => ['record:' + id, 'grade:' + JSON.stringify(grade)])];
    if (target.getMaxRows() < values.length) target.insertRowsAfter(target.getMaxRows(), values.length - target.getMaxRows());
    const range = target.getRange(1, 1, values.length, 2);
    range.setNumberFormat('@'); range.setValues(values);
    SpreadsheetApp.flush();
  }
  return {ok: true, imported, skipped, pending};
}

function normalProfile_(profile) {
  const text = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') : '';
  const classInfo = text(profile?.classInfo);
  // Standard class/roll-number forms such as S4A-05, 4A/05 and 4A (05).
  const standard = /^(?:s)?(\d[a-z]?)\s*[-/#(\s]+\s*(\d{1,3})\)?$/.exec(classInfo);
  return {
    name: text(profile?.name),
    classInfo: standard ? standard[1] + '-' + Number(standard[2]) : classInfo,
    classGroup: standard ? standard[1] : classInfo.replace(/^s(?=\d[a-z]?$)/, ''),
    email: typeof profile?.email === 'string' ? profile.email.trim().toLowerCase() : '',
  };
}
function reflectionProfile_(profile) {
  const fields = {name: 40, classInfo: 30, email: 254};
  const cleaned = {};
  for (const [key, maximum] of Object.entries(fields)) {
    const value = typeof profile?.[key] === 'string' ? profile[key].trim() : '';
    if (value.length > maximum) return null;
    cleaned[key] = value;
  }
  return Object.values(cleaned).some(Boolean) ? cleaned : null;
}
function profileMatches_(input, old) {
  const exact = ['name', 'classInfo', 'email'].filter(key => input[key] && input[key] === old[key]).length;
  return exact || (input.classGroup && input.classGroup === old.classGroup ? 0.5 : 0);
}
function reflectionGroups_(submitted) {
  const groups = new Map();
  for (const entry of submitted) {
    const profile = normalProfile_(entry.record.profile);
    const key = profile.name && profile.email ? JSON.stringify([profile.name, profile.email]) : entry.record.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({...entry, profile});
  }
  return groups;
}
function matchReflectionGroup_(profile, group) {
  return Math.max(...group.map(entry => profileMatches_(profile, entry.profile)));
}
function reflectionScope_(group) {
  return digest(JSON.stringify(group.map(entry => entry.record.id).sort()));
}
function startReflection_(book, sheet, {profile, proofs}) {
  const pending = {ok: true, mode: 'pending'};
  const input = reflectionProfile_(profile);
  if (!input || !Array.isArray(proofs) || !proofs.length || proofs.length > 5000) return pending;
  const supplied = new Map(proofs.filter(proof => typeof proof?.id === 'string' &&
    typeof proof.token === 'string' && proof.token.length >= 64 && proof.token.length <= 128)
    .map(proof => [proof.id, proof.token]));
  if (!supplied.size) return pending;
  const normal = normalProfile_(input);
  const eligible = [];
  for (const group of reflectionGroups_(submittedRecords_(sheet)).values()) {
    const proven = group.filter(entry => supplied.has(entry.record.id) &&
      equalHash(digest(supplied.get(entry.record.id)), entry.tokenHash));
    if (!proven.length) continue;
    const matches = matchReflectionGroup_(normal, proven);
    if (matches >= 1) eligible.push({group, proven, matches});
  }
  eligible.sort((a, b) => b.matches - a.matches);
  const best = eligible[0];
  if (!best || best.matches === eligible[1]?.matches || best.proven.length !== best.group.length) return pending;

  // An individual write token only proves that particular submission.
  const selection = selectReflection_(readGrades_(book), best.proven);
  const {record, score, scoresReady, gradeState, latestId, latestSubmittedAt} = selection;
  const authorization = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('reflection:session:' + authorization, JSON.stringify({
    id: record.id, score, scoresReady, latestId, scope: reflectionScope_(best.group),
  }), 1200);
  delete record.grade;
  return {ok: true, mode: 'original', authorization, record, score, scoresReady, gradeState,
    latest: record.id === latestId, latestSubmittedAt};
}
function selectReflection_(grades, owned) {
  if (!owned.length) return null;
  // Within one module, stable ID breaks a tie only when timestamps are identical.
  owned.sort((a, b) => Date.parse(b.record.submittedAt) - Date.parse(a.record.submittedAt) ||
    a.record.id.localeCompare(b.record.id));
  const latest = owned[0].record;
  let selected = owned[0], score = null, scoresReady = true;
  for (const entry of owned) {
    const grade = grades.get(entry.record.id);
    if (!grade || !['graded', 'ungraded'].includes(grade.state)) scoresReady = false;
    if (grade?.state === 'graded' && (score === null || grade.score > score)) {
      selected = entry; score = grade.score;
    }
  }
  return {...selected, score, scoresReady, gradeState: grades.get(selected.record.id)?.state || 'unknown',
    latestId: latest.id, latestSubmittedAt: latest.submittedAt};
}
function submitReflection_(book, sheet, {authorization, id, confirmed, reflection}) {
  const denied = {ok: false, code: 'REFLECTION_REVIEW_AGAIN'};
  if (typeof authorization !== 'string' || !/^[a-f0-9-]{72}$/i.test(authorization)) return denied;
  const session = JSON.parse(CacheService.getScriptCache().get('reflection:session:' + authorization) || 'null');
  if (!session || session.id !== id || confirmed !== true) return denied;
  if (!validReflectionText_(reflection)) {
    return {ok: false, code: 'REFLECTION_TEXT_INVALID'};
  }
  const group = Array.from(reflectionGroups_(submittedRecords_(sheet)).values())
    .find(entries => entries.some(entry => entry.record.id === id));
  if (!group) return denied;
  const target = group.find(entry => entry.record.id === id);
  if (hasReflection_(target.record)) {
    return {ok: true, id, reflectionSubmittedAt: target.record.reflectionSubmittedAt, reflection: target.record.form.reflection};
  }
  if (reflectionScope_(group) !== session.scope) return denied;
  const selection = selectReflection_(readGrades_(book), group);
  if (!selection || selection.record.id !== id || selection.score !== session.score ||
      selection.latestId !== session.latestId || !selection.scoresReady || !session.scoresReady) {
    return {ok: false, code: 'REFLECTION_REVIEW_AGAIN'};
  }
  return completeReflection_(sheet, selection, reflection);
}
function validReflectionText_(text) {
  return typeof text === 'string' && Boolean(text.trim()) && text.length <= 3500;
}
function completeReflection_(sheet, {record, rowNumber, tokenHash}, reflection, requestId) {
  const at = new Date().toISOString();
  record.form.reflection = reflection;
  record.reflectionSubmittedAt = at;
  record.savedAt = new Date(Math.max(Date.now(), (Date.parse(record.savedAt) || 0) + 1)).toISOString();
  record.events.push({at, phase: 4, type: 'reflection_submitted', detail: requestId ? {requestId} : {}});
  writeRecord_(sheet, rowNumber, tokenHash, record);
  return {ok: true, id: record.id, reflectionSubmittedAt: at, reflection};
}

function reflectionRequests_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().map(([id, status, json], index) => {
    if (typeof id !== 'string' || !id.startsWith('request:') || typeof json !== 'string' || !json.startsWith('request:')) {
      throw Error('待核對反思工作表資料不完整。');
    }
    return {id: id.slice(8), status, ...JSON.parse(json.slice(8)), rowNumber: index + 2};
  });
}
function saveReflectionRequest_(book, {id, profile, reflection}) {
  const entered = reflectionProfile_(profile);
  if (!entered || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !validReflectionText_(reflection)) {
    return {ok: false, code: 'REFLECTION_TEXT_INVALID'};
  }
  let sheet = book.getSheetByName(REFLECTION_REQUESTS);
  const existing = sheet && sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues() : [];
  if (existing.some(([key]) => key === 'request:' + id)) return {ok: true, id};
  if (!sheet) {
    sheet = book.insertSheet(REFLECTION_REQUESTS);
    sheet.getRange(1, 1, 1, 3).setValues([['補交識別碼', '已更新原提交', '補交資料']]);
  }
  const row = sheet.getLastRow() + 1;
  if (sheet.getMaxRows() < row) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  const data = {profile: entered, reflection, savedAt: new Date().toISOString()};
  const range = sheet.getRange(row, 1, 1, 3);
  range.setNumberFormat('@');
  range.setValues([['request:' + id, '', 'request:' + JSON.stringify(data)]]);
  SpreadsheetApp.flush();
  return {ok: true, id};
}
function listReflectionRequests_(book, sheet) {
  const pending = reflectionRequests_(book.getSheetByName(REFLECTION_REQUESTS))
    .filter(entry => !entry.status.startsWith('record:'));
  if (!pending.length) return {ok: true, requests: []};
  const submitted = submittedRecords_(sheet);
  const grades = readGrades_(book);
  const groups = Array.from(reflectionGroups_(submitted).values(), group => ({group, selected: selectReflection_(grades, group)}));
  const requests = pending.map(({id, profile, reflection, savedAt, status}) => {
    const normal = normalProfile_(profile);
    const candidates = groups.map(({group, selected}) => ({selected, matches: matchReflectionGroup_(normal, group)}))
      .filter(candidate => candidate.matches)
      .sort((a, b) => b.matches - a.matches)
      .map(({selected: {record, scoresReady}}) => {
        return {id: record.id, profile: record.profile, submittedAt: record.submittedAt,
          completed: hasReflection_(record), scoresReady};
      });
    if (status.startsWith('link:')) {
      const linked = submitted.find(({record}) => record.id === status.slice(5));
      if (linked && appliedReflection_(linked.record, id)) {
        const {record} = linked;
        return {id, profile, reflection, savedAt, candidates: [{id: record.id, profile: record.profile,
          submittedAt: record.submittedAt, completed: false, scoresReady: true}]};
      }
    }
    return {id, profile, reflection, savedAt, candidates};
  });
  return {ok: true, requests};
}
function applyReflectionRequest_(book, sheet, {requestId, id}) {
  const inbox = book.getSheetByName(REFLECTION_REQUESTS);
  const entry = reflectionRequests_(inbox).find(request => request.id === requestId);
  if (!entry) throw Error('找不到待核對反思。');
  if (entry.status.startsWith('record:')) return {ok: true, id: entry.status.slice(7)};
  const submitted = submittedRecords_(sheet);
  const linked = entry.status.startsWith('link:') && submitted.find(({record}) => record.id === entry.status.slice(5));
  if (linked && appliedReflection_(linked.record, requestId)) {
    writeReflectionRequestStatus_(inbox, entry, 'record:' + linked.record.id);
    return {ok: true, id: linked.record.id};
  }
  const group = Array.from(reflectionGroups_(submitted).values())
    .find(entries => entries.some(candidate => candidate.record.id === id));
  if (!group || !matchReflectionGroup_(normalProfile_(entry.profile), group)) throw Error('請重新核對原提交紀錄。');
  const selection = selectReflection_(readGrades_(book), group);
  if (!selection.scoresReady || selection.record.id !== id) throw Error('評分或原提交紀錄已更新。請重新讀取。');
  if (hasReflection_(selection.record)) throw Error('這份原紀錄已完成。');
  // Persist the intended target first so a retry can reconcile either write.
  writeReflectionRequestStatus_(inbox, entry, 'link:' + id);
  completeReflection_(sheet, selection, entry.reflection, requestId);
  writeReflectionRequestStatus_(inbox, entry, 'record:' + id);
  return {ok: true, id};
}
function appliedReflection_(record, requestId) {
  return hasReflection_(record) && record.events.some(event =>
    event.type === 'reflection_submitted' && event.at === record.reflectionSubmittedAt && event.detail?.requestId === requestId);
}
function writeReflectionRequestStatus_(inbox, entry, status) {
  const range = inbox.getRange(entry.rowNumber, 2, 1, 1);
  range.setNumberFormat('@');
  range.setValues([[status]]);
  SpreadsheetApp.flush();
}
