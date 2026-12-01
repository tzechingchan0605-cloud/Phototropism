const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

async function testReflection({ base, collectorPort, temp, auth, call, allCloud, rows, mail, advance }) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === base || url.origin === `http://127.0.0.1:${collectorPort}` ? route.continue() : route.abort();
    });
    const teacher = await context.newPage(), student = await context.newPage();
    const errors = [];
    [teacher, student].forEach(page => page.on("pageerror", error => errors.push(error.message)));
    const fillProfile = async (page, {name, classInfo, email}) => {
      await page.fill("#profileName", name);
      await page.fill("#profileClass", classInfo);
      await page.fill("#profileEmail", email);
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
      ["b", b, latest, 29], ["tie-earlier", tie, older, 15], ["tie-latest", tie, latest, 15],
      ["zero-older", zero, older, 0], ["zero-ungraded", zero, latest, null],
      ["all-earlier", ungraded, older, null], ["all-latest", ungraded, latest, null, 2],
      ["incomplete-best", incomplete, older, 20], ["incomplete-recent", incomplete, latest, null],
      ["shared-one", shared, older, null], ["shared-two", {...shared, name: "共用電郵二", classInfo: "S4A-08"}, latest, null],
      ["calculated", calculated, latest, null],
    ];
    const token = "reflection-fixture".repeat(4);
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

    async function verify(p, destination = p.email) {
      advance();
      const before = mail.length;
      await fillProfile(student, p);
      await student.click("#startReflectionLookup");
      await student.locator("#reflectionVerification").waitFor();
      assert(await student.locator("#reflectionReview").isHidden());
      assert.equal(await student.locator("#reflectionOriginalAnswers").innerText(), "");
      assert.equal(mail.length, before + 1);
      assert.equal(mail.at(-1).to, destination);
      const code = mail.at(-1).body.match(/\b\d{6}\b/)[0];
      await student.fill("#reflectionCode", code);
      await student.click("#reflectionVerification button");
      await student.locator("#reflectionReview").waitFor();
    }
    const reviewText = selector => student.locator(selector).innerText();
    const back = () => student.click("#reflectionBack");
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

    // Class-only matches do not reveal names, addresses or answers, including a shared registered mailbox.
    for (const person of [{...b, name: "另一姓名", email: "unknown@example.com"}, shared]) {
      advance();
      const before = mail.length, result = call({ action: "startReflection", profile: person });
      assert.deepEqual(Object.keys(result).sort(), ["challenge", "ok"]);
      assert.equal(mail.length, before);
      assert.deepEqual(call({ action: "verifyReflection", challenge: result.challenge, code: "123456" }),
        {ok: false, code: "REFLECTION_VERIFY_FAILED"});
    }
    // OTP guesses are limited and cannot yield a record before verification.
    advance();
    const limited = call({ action: "startReflection", profile: b });
    const limitedCode = mail.at(-1).body.match(/\b\d{6}\b/)[0];
    const badCode = limitedCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++)
      assert.equal(call({ action: "verifyReflection", challenge: limited.challenge, code: badCode }).code, "REFLECTION_VERIFY_FAILED");
    assert.equal(call({ action: "verifyReflection", challenge: limited.challenge, code: limitedCode }).code, "REFLECTION_VERIFY_FAILED");

    await verify({...a, email: "typo.example.com"}, a.email);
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
    assert.equal(wrongId.code, "REFLECTION_VERIFY_FAILED");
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

    assert(call({action: "save", token, record: {...knownBefore,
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

    await verify({...tie, name: "姓名填錯"});
    assert.match(await reviewText("#reflectionOriginalAnswers"), /tie-latest/);
    assert.match(await reviewText("#reflectionGrade"), /15 分/);
    assert(await student.locator("#reflectionLatestDate").isHidden());
    await back();

    await verify({...zero, classInfo: "S9Z-99"});
    assert.match(await reviewText("#reflectionOriginalAnswers"), /zero-older/);
    assert.match(await reviewText("#reflectionGrade"), /0 分/);
    await back();
    await verify(ungraded);
    assert.match(await reviewText("#reflectionOriginalAnswers"), /all-latest/);
    assert.match(await reviewText("#reflectionOriginalAnswers"), /學習重點/);
    assert.equal(await reviewText("#reflectionGrade"), "未評分");
    assert.match(await reviewText("#reflectionGradeNotice"), /所有紀錄已確認未評分/);
    await back();
    await verify(incomplete);
    assert.match(await reviewText("#reflectionGradeNotice"), /評分資料未齊/);
    assert(await student.locator("#reflectionConfirmation").isHidden());
    await back();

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
    assert.deepEqual(errors, []);
    console.log("PASS (SIMULATED): reflection OTP isolation, each mistyped field, same-class/shared-mailbox privacy, original time/answers, highest and ties, zero vs ungraded, all ungraded, grade import/pending, confirmation, retry/stale writes, one completed row in actual XLSX.");
  } finally {
    await browser.close();
  }
}

module.exports = { testReflection };
