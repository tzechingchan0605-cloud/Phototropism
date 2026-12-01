const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

async function testReflection({ base, collectorPort, temp, auth, call, allCloud, rows, failNextPairReceipt }) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const routeLocal = route => {
      const url = new URL(route.request().url());
      return url.origin === base || url.origin === `http://127.0.0.1:${collectorPort}` ? route.continue() : route.abort();
    };
    await context.route("**/*", routeLocal);
    const teacher = await context.newPage(), student = await context.newPage();
    const errors = [];
    [teacher, student].forEach(page => page.on("pageerror", error => errors.push(error.message)));
    const fillProfile = async (page, {name, classInfo, email}) => {
      await page.fill("#profileName", name || "");
      await page.fill("#profileClass", classInfo || "");
      await page.fill("#profileEmail", email || "");
    };
    const profile = (name, roll, login) => ({ name, classInfo: "S4A-" + roll, email: login + "@example.com" });
    const a = profile("反思甲同學", "01", "reflection-a");
    const b = profile("反思乙同學", "02", "reflection-b");
    const tie = profile("反思同分", "03", "reflection-tie");
    const zero = profile("反思零分", "04", "reflection-zero");
    const ungraded = profile("反思未評", "05", "reflection-ungraded");
    const incomplete = profile("反思待同步", "06", "reflection-incomplete");
    const shared = profile("共用電郵一", "07", "reflection-shared");
    const calculated = profile("反思總分公式", "09", "reflection-calculated");
    const older = "2026-09-08T07:30:10.000Z", latest = "2026-10-19T01:05:06.000Z";
    const fixtures = [
      ["a-best", a, older, 25], ["a-latest", a, latest, 22], ["a-draft", a, null, null],
      ["b", b, latest, 29], ["b-earlier", b, older, 12], ["tie-earlier", tie, older, 15], ["tie-latest", tie, latest, 15],
      ["zero-older", zero, older, 0], ["zero-ungraded", zero, latest, null],
      ["all-earlier", ungraded, older, null], ["all-latest", ungraded, latest, null, 2],
      ["incomplete-best", incomplete, older, 20], ["incomplete-recent", incomplete, latest, null],
      ["shared-one", shared, older, null], ["shared-two", {...shared, name: "共用電郵二", classInfo: "S4A-08"}, latest, null],
      ["calculated", calculated, latest, null],
    ];
    const tokens = new Map(), backups = {};
    const endpoint = `http://127.0.0.1:${collectorPort}/collector`;
    await teacher.goto(base);
    for (const [id, p, submitted, , version] of fixtures) {
      const record = await teacher.evaluate(({ id, p, submitted, version }) => {
        const r = fresh(p);
        r.id = "reflection-" + id;
        r.createdAt = "2026-09-07T00:00:00.000Z";
        r.savedAt = "2026-10-22T00:00:00.000Z";
        r.submittedAt = submitted;
        if (version) r.experimentVersion = version;
        r.form.observation = "原始學生答案 " + id;
        if (submitted) r.finalAnswers = { at: submitted, form: structuredClone(r.form), observations: {}, setup: r.setup, variables: r.variables, assumptions: [] };
        return r;
      }, { id, p, submitted, version });
      const token = crypto.randomUUID() + crypto.randomUUID();
      tokens.set(record.id, token);
      if (id !== "b" && id !== "b-earlier") {
        backups[record.id] = { token, record, acknowledgements: {[endpoint]: record.savedAt} };
      }
      assert(call({ action: "save", token, record: { ...record, grade: {state: "graded", score: 29, manual: {}} } }).ok);
    }
    const recordsBeforeImport = JSON.stringify(rows);
    const countBeforeImport = rows.length;
    const knownBefore = allCloud().find(r => r.id === "reflection-a-best");
    assert.equal(knownBefore.grade, undefined);
    assert(!call({ action: "importGrades", entries: [] }).ok);

    await fillProfile(teacher, profile("教師測試", "00", "unused"));
    await teacher.fill("#profileEmail", auth.teacherEmail);
    await teacher.click("#startInvestigation");
    await teacher.fill("#teacherPassword", auth.password);
    await teacher.click("#teacherLogin button");
    await teacher.locator("#gradeImportForm").waitFor();
    const exportBook = async name => {
      const pending = teacher.waitForEvent("download");
      await teacher.click("#exportExcel");
      const result = await pending;
      const file = path.join(temp, name);
      await result.saveAs(file);
      return file;
    };
    const beforeWorkbook = await exportBook("reflection-before.xlsx");
    const gradedWorkbook = path.join(temp, "reflection-graded.xlsx");
    execFileSync("python3", ["-c", `
from openpyxl import load_workbook
import json, sys
book = load_workbook(sys.argv[1])
scores = json.loads(sys.argv[3])
sheet = book['教師評分']
for row in range(2, sheet.max_row + 1):
    key = sheet[f'A{row}'].value
    if key not in scores:
        continue
    sheet[f'B{row}'] = 'Excel 名稱已更正'
    if scores[key] is not None:
        sheet[f'AE{row}'] = scores[key]
    if key in ('reflection-a-best', 'reflection-incomplete-recent'):
        sheet[f'E{row}'] = 0
    if key == 'reflection-calculated':
        for col, value in {'E':0,'L':2,'N':1,'Q':1,'W':3,'AG':5}.items():
            sheet[f'{col}{row}'] = value
book.save(sys.argv[2])
`, beforeWorkbook, gradedWorkbook, JSON.stringify(Object.fromEntries(fixtures.map(([id, , , score]) => ["reflection-" + id, score])))]);

    async function verify(p) {
      await fillProfile(student, p);
      await student.click("#startReflectionLookup");
      await student.locator("#reflectionReview").waitFor();
      assert.equal(await student.locator("#reflectionCode").count(), 0);
    }
    const reviewText = selector => student.locator(selector).innerText();
    const back = () => student.click("#reflectionBack");
    await student.addInitScript(data => localStorage.setItem("phototropismLab.appsScriptSync.v1", JSON.stringify(data)), backups);
    await student.goto(base);
    assert(await student.locator("#profileActions").isHidden());
    await verify(incomplete);
    assert.match(await reviewText("#reflectionGradeNotice"), /評分資料未齊/);
    assert(!/最高分/.test(await reviewText("#reflectionGradeNotice")));
    assert(await student.locator("#reflectionConfirmation").isHidden());
    await back();

    await teacher.locator("#gradeWorkbook").setInputFiles(gradedWorkbook);
    await teacher.check("#confirmUngradedRows");
    await teacher.click("#gradeImportForm button");
    await teacher.waitForFunction(() => document.querySelector("#gradeImportStatus").textContent.includes("已同步"));
    assert.equal(JSON.stringify(rows), recordsBeforeImport, "Grade import must not alter any submission row");
    assert.deepEqual(allCloud().find(r => r.id === "reflection-a-best").grade, { state: "graded", score: 25, manual: {initial: 0} });
    assert.equal(allCloud().find(r => r.id === "reflection-incomplete-recent").grade.state, "pending");
    assert.equal(allCloud().find(r => r.id === "reflection-calculated").grade.score, 12);

    // Profile matches and possession of another attempt's token never disclose the victim's originals.
    const pending = { ok: true, mode: "pending" };
    assert.deepEqual(call({ action: "startReflection", profile: b }), pending);
    assert.deepEqual(call({ action: "startReflection", profile: b, proofs: [
      { id: "reflection-b", token: "x".repeat(72) },
      { id: "reflection-b-earlier", token: tokens.get("reflection-b-earlier") },
    ] }), pending);
    assert.deepEqual(call({ action: "startReflection", profile: {email: shared.email}, proofs: [
      { id: "reflection-shared-one", token: tokens.get("reflection-shared-one") },
      { id: "reflection-shared-two", token: tokens.get("reflection-shared-two") },
    ] }), pending);

    await verify({ name: a.name });
    assert.match(await reviewText("#reflectionOriginalAnswers"), /原始學生答案 a-best/);
    assert.match(await reviewText("#reflectionOriginalAnswers"), /學習重點/);
    assert(!/原始學生答案 b|原始學生答案 a-latest/.test(await reviewText("#reflectionOriginalAnswers")));
    assert.equal(await student.getAttribute("#reflectionOriginalTime", "datetime"), older);
    assert.match(await reviewText("#reflectionOriginalTime"), /15:30:10/);
    assert.equal(await student.getAttribute("#reflectionLatestTime", "datetime"), latest);
    assert(await student.locator("#reflectionLatestDate").isVisible());
    assert.match(await reviewText("#reflectionGradeNotice"), /最高分/);
    assert.match(await reviewText("#reflectionGrade"), /25 分/);
    assert(await student.locator("#reflectionSupplement").isHidden());
    await student.check("#confirmReflectionRecord");
    await student.locator("#reflectionSupplement").waitFor();
    await student.uncheck("#confirmReflectionRecord");
    assert(await student.locator("#reflectionSupplement").isHidden());
    await student.check("#confirmReflectionRecord");
    let submittedRequest;
    student.on("request", request => {
      if (!request.url().endsWith("/rpc") || request.method() !== "POST") return;
      const body = JSON.parse(request.postData());
      if (body.action === "submitReflection") submittedRequest = body;
    });
    const reflected = "補交的反思第一版。";
    await student.fill("#supplementReflectionText", reflected);
    await student.click("#reflectionSupplement button");
    await student.locator("#reflectionCompletion").waitFor();
    const wrongId = call({...submittedRequest, id: "reflection-b"});
    assert.equal(wrongId.code, "REFLECTION_REVIEW_AGAIN");
    const receipt = call({...submittedRequest, reflection: "重試不可覆蓋文字。"});
    assert.equal(receipt.reflection, reflected);
    assert.equal(rows.length, countBeforeImport);
    const otherRows = list => JSON.stringify(list.filter(row => row[0] !== "record:" + receipt.id));
    assert.equal(otherRows(rows), otherRows(JSON.parse(recordsBeforeImport)));
    const [updated] = allCloud().filter(r => r.id === receipt.id);
    assert.equal(updated.reflectionSubmittedAt, receipt.reflectionSubmittedAt);
    assert.deepEqual(updated.finalAnswers, knownBefore.finalAnswers);
    assert.equal(updated.submittedAt, knownBefore.submittedAt);
    assert.deepEqual(updated.form, {...knownBefore.form, reflection: reflected});
    assert.equal(updated.grade.score, 25);
    assert.equal(updated.events.filter(e => e.type === "reflection_submitted").length, 1);

    assert(call({action: "save", token: tokens.get(knownBefore.id), record: {...knownBefore,
      savedAt: new Date(Date.parse(updated.savedAt) + 1000).toISOString(),
      form: {...knownBefore.form, observation: "舊分頁不可覆寫"},
      submittedAt: latest,
    }}).ok);
    const afterStale = allCloud().find(r => r.id === receipt.id);
    assert.deepEqual(afterStale.form, updated.form);
    assert.deepEqual(afterStale.events, updated.events);
    assert.equal(afterStale.submittedAt, updated.submittedAt);
    assert.equal(afterStale.reflectionSubmittedAt, updated.reflectionSubmittedAt);
    await back();
    await verify(a);
    assert(await student.locator("#reflectionCompletion").isVisible());
    assert(await student.locator("#reflectionConfirmation").isHidden());
    await back();

    await verify({ ...tie, name: "姓名填錯" });
    assert.match(await reviewText("#reflectionOriginalAnswers"), /tie-latest/);
    assert.match(await reviewText("#reflectionGrade"), /15 分/);
    assert(await student.locator("#reflectionLatestDate").isHidden());
    await back();

    await verify({ email: zero.email });
    assert.match(await reviewText("#reflectionOriginalAnswers"), /zero-older/);
    assert.match(await reviewText("#reflectionGrade"), /0 分/);
    await back();
    await verify({ classInfo: ungraded.classInfo });
    assert.match(await reviewText("#reflectionOriginalAnswers"), /all-latest/);
    assert.match(await reviewText("#reflectionOriginalAnswers"), /學習重點/);
    assert.equal(await reviewText("#reflectionGrade"), "未評分");
    assert.match(await reviewText("#reflectionGradeNotice"), /所有紀錄已確認未評分/);
    await back();
    await verify(incomplete);
    assert.match(await reviewText("#reflectionGradeNotice"), /評分資料未齊/);
    assert(await student.locator("#reflectionConfirmation").isHidden());
    await back();

    // A different browser can start with any one field. It cannot see the original answers.
    const freshContext = await browser.newContext();
    await freshContext.route("**/*", routeLocal);
    const freshStudent = await freshContext.newPage();
    freshStudent.on("pageerror", error => errors.push(error.message));
    await freshStudent.goto(base);
    for (const oneField of [{ name: b.name }, { email: b.email }, { classInfo: b.classInfo }]) {
      await fillProfile(freshStudent, oneField);
      assert(await freshStudent.locator("#startInvestigation").isHidden());
      await freshStudent.click("#startReflectionLookup");
      await freshStudent.locator("#reflectionSupplement").waitFor();
      assert(await freshStudent.locator("#reflectionReview").isHidden());
      assert.equal(await freshStudent.locator("#reflectionOriginalAnswers").innerText(), "");
      assert.match(await freshStudent.locator("#reflectionPendingLearning").innerText(), /學習重點/);
      if (!oneField.classInfo) await freshStudent.click("#reflectionBack");
    }
    let queuedRequest;
    freshStudent.on("request", request => {
      if (!request.url().endsWith("/rpc") || request.method() !== "POST") return;
      const body = JSON.parse(request.postData());
      if (body.action === "saveReflectionRequest") queuedRequest = body;
    });
    const queuedText = "另一裝置提交的反思。";
    const beforeQueue = JSON.stringify(rows);
    await freshStudent.fill("#supplementReflectionText", queuedText);
    await freshStudent.click("#reflectionSupplement button");
    await freshStudent.waitForFunction(() => document.querySelector("#reflectionLookupStatus").textContent.includes("已收到反思"));
    assert.deepEqual(call({...queuedRequest, reflection: "重試不可覆蓋反思"}), {ok: true, id: queuedRequest.id});
    assert.equal(JSON.stringify(rows), beforeQueue);
    assert.equal(call({action: "listReflectionRequests"}).code, "TEACHER_AUTH_FAILED");
    assert.equal(call({action: "applyReflectionRequest", requestId: queuedRequest.id, id: "reflection-b"}).code, "TEACHER_AUTH_FAILED");
    const inbox = call({...auth, action: "listReflectionRequests"}).requests;
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].reflection, queuedText);
    assert(!inbox[0].candidates.some(r => r.id === "reflection-b-earlier"));
    assert(!call({...auth, action: "applyReflectionRequest", requestId: queuedRequest.id, id: "reflection-b-earlier"}).ok);

    // Export must use the cloud-updated row even with an older local copy.
    await teacher.evaluate(record => {
      record.savedAt = new Date(Date.now() + 3600000).toISOString();
      const previous = records();
      localStorage.setItem("phototropismLab.records.v1", JSON.stringify([...previous, record]));
    }, knownBefore);
    const afterWorkbook = await exportBook("reflection-after.xlsx");
    execFileSync("python3", ["-c", `
from openpyxl import load_workbook
import sys
book = load_workbook(sys.argv[1], data_only=True)
assert len(book.sheetnames) == 8
answers = [r for r in book['學生探究答案'].values if str(r[0]).startswith('reflection-')]
assert len(answers) == int(sys.argv[2])
completed = [r for r in answers if r[3] == '已完成']
assert len(completed) == 1
assert completed[0][0] == 'reflection-a-best'
assert completed[0][4] == '原始學生答案 a-best'
assert completed[0][18] == sys.argv[3]
scoring = {r[0]:r for r in book['教師評分'].values}
assert scoring['reflection-a-best'][4] == 0
assert scoring['reflection-a-best'][30] == 25
assert scoring['reflection-zero-older'][30] == 0
assert scoring['reflection-zero-ungraded'][30] is None
`, afterWorkbook, String(fixtures.length), reflected]);
    await teacher.click("#reviewReflectionRequests");
    const queued = teacher.locator("#reflectionRequests article", {hasText: queuedText});
    await queued.waitFor();
    await queued.locator("select").selectOption("reflection-b");
    failNextPairReceipt();
    await queued.locator("button").click();
    await teacher.waitForFunction(() => document.querySelector("#reflectionInboxStatus").textContent.includes("配對確認未儲存"));
    assert.equal(allCloud().find(r => r.id === "reflection-b").form.reflection, queuedText);
    await teacher.click("#reviewReflectionRequests");
    await queued.locator("select").selectOption("reflection-b");
    await queued.locator("button").click();
    await teacher.waitForFunction(() => document.querySelector("#reflectionInboxStatus").textContent.includes("已將反思加入"));
    assert.deepEqual(call({...auth, action: "applyReflectionRequest", requestId: queuedRequest.id, id: "reflection-b"}), {ok: true, id: "reflection-b"});
    assert.deepEqual(call({...auth, action: "listReflectionRequests"}).requests, []);
    const paired = allCloud().find(r => r.id === "reflection-b");
    assert.equal(paired.form.reflection, queuedText);
    assert.equal(paired.form.observation, "原始學生答案 b");
    assert.equal(paired.submittedAt, latest);
    assert.equal(paired.grade.score, 29);
    assert.equal(paired.events.filter(event => event.type === "reflection_submitted").length, 1);
    assert.equal(rows.length, countBeforeImport);
    const matchedBook = await exportBook("reflection-matched.xlsx");
    execFileSync("python3", ["-c", `
from openpyxl import load_workbook
import sys
book = load_workbook(sys.argv[1], data_only=True)
matching = [row for row in book['學生探究答案'].values if row[0] == 'reflection-b']
assert len(matching) == 1
assert matching[0][3] == '已完成' and matching[0][18] == sys.argv[2]
`, matchedBook, queuedText]);
    assert.deepEqual(errors, []);
    console.log("PASS (SIMULATED): reflection without email codes, one-field intake, browser-token and same-class privacy, original time/answers, highest and ties, zero vs ungraded, all ungraded, grade import/pending, confirmation, queued cross-device matching, retry/stale writes, one completed row per original ID in actual XLSX.");
  } finally {
    await browser.close();
  }
}

module.exports = { testReflection };
