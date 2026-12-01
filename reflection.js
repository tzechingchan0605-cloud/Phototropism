"use strict";

(() => {
  const dialog = $("#reflectionDialog");
  const verifyForm = $("#reflectionVerification");
  const review = $("#reflectionReview");
  const supplement = $("#reflectionSupplement");
  const confirmation = $("#confirmReflectionRecord");
  const lookupStatus = $("#reflectionLookupStatus");
  const supplementStatus = $("#supplementReflectionStatus");
  const dateFormat = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const teacherHelp = "未能確認紀錄。請返回核對個人資料，或聯絡老師。";
  let lookup;

  function showDate(id, value) {
    const element = $("#" + id);
    element.dateTime = value;
    element.textContent = dateFormat.format(new Date(value));
  }

  function showReview(result) {
    const { record, latest, latestSubmittedAt, gradeState, score, scoresReady } = result;
    if (!valid(record) || !Number.isFinite(Date.parse(record.submittedAt)) ||
        !Number.isFinite(Date.parse(latestSubmittedAt)) || !result.authorization)
      throw Error("Invalid reflection review");
    const answers = $("#reflectionOriginalAnswers");
    const snapshot = record.finalAnswers;
    const original = { ...record };
    for (const field of ["observations", "setup", "variables", "assumptions", "tipInquiry", "extension"]) {
      if (snapshot?.[field] != null) original[field] = snapshot[field];
    }
    original.form = { ...record.form, ...snapshot?.form, reflection: record.form.reflection };
    answers.innerHTML = report(valid(original) ? original : record, true);
    VL3Language.translateTree(answers);
    $("#reflectionRecordOwner").textContent = record.profile.name + "｜" + record.profile.classInfo;
    showDate("reflectionOriginalTime", record.submittedAt);
    showDate("reflectionLatestTime", latestSubmittedAt);
    $("#reflectionLatest").textContent = latest ? "這份紀錄是最近一次遞交。" : "這份紀錄早於最近一次遞交。";
    $("#reflectionLatestDate").hidden = latest;
    const mark = $("#reflectionGrade");
    mark.replaceChildren();
    if (Number.isFinite(score)) {
      const amount = document.createElement("span");
      amount.textContent = score + " ";
      mark.append(amount, document.createTextNode("分"));
    } else {
      mark.textContent = gradeState === "ungraded" ? "未評分" : "評分待確認";
    }
    $("#reflectionGradeNotice").textContent = !scoresReady
      ? "評分資料未齊。現時顯示暫選紀錄，請老師同步評分後再核對及補交。"
      : Number.isFinite(score) ? "已按最高分選出紀錄。" : "所有紀錄已確認未評分，已選出最近一次遞交。";
    const completed = complete(record);
    $("#reflectionCompletion").hidden = !completed;
    $("#reflectionConfirmation").hidden = completed || !scoresReady;
    $('label[for="supplementReflectionText"]').textContent =
      record.experimentVersion >= 19 ? REFLECTION_PROMPT : LEGACY_REFLECTION_PROMPT;
    $("#supplementReflectionContext").innerHTML = reflectionContext();
    lookup.result = result;
    verifyForm.hidden = true;
    lookupStatus.textContent = "";
    review.hidden = false;
    dialog.scrollTop = 0;
    $("#reflectionTitle").setAttribute("tabindex", "-1");
    $("#reflectionTitle").focus();
  }

  function back() {
    lookup = null;
    verifyForm.reset();
    verifyForm.hidden = true;
    supplement.reset();
    supplement.hidden = true;
    supplementStatus.textContent = "";
    review.hidden = true;
    confirmation.checked = false;
    $("#reflectionOriginalAnswers").replaceChildren();
    $("#reflectionRecordOwner").textContent = "";
    $("#supplementReflectionContext").replaceChildren();
    dialog.close();
    $("#profileDialog").showModal();
    $("#profileName").focus();
  }

  $("#startReflectionLookup").onclick = async () => {
    const profile = readProfile();
    if (!profile.name || !profile.classInfo || !profile.email) return;
    lookup = {};
    const attempt = lookup;
    $("#profileDialog").close();
    verifyForm.hidden = true;
    lookupStatus.textContent = "正在核對資料……";
    dialog.showModal();
    try {
      const { challenge } = await cloudSync.startReflection(profile);
      if (attempt !== lookup) return;
      lookup.challenge = challenge;
      lookupStatus.textContent = "";
      verifyForm.hidden = false;
      $("#reflectionCode").focus();
    } catch {
      if (attempt === lookup) lookupStatus.textContent = teacherHelp;
    }
  };
  $("#reflectionBack").onclick = back;
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    back();
  });
  verifyForm.onsubmit = async (event) => {
    event.preventDefault();
    const attempt = lookup;
    if (!attempt?.challenge || attempt.verifying) return;
    attempt.verifying = true;
    const button = verifyForm.querySelector("button");
    button.disabled = true;
    lookupStatus.textContent = "正在核對驗證碼……";
    try {
      const result = await cloudSync.verifyReflection(attempt.challenge, $("#reflectionCode").value);
      if (attempt === lookup) showReview(result);
    } catch {
      if (attempt === lookup) lookupStatus.textContent = teacherHelp;
    } finally {
      attempt.verifying = false;
      button.disabled = false;
    }
  };
  confirmation.onchange = () => {
    supplement.hidden = !confirmation.checked;
    if (confirmation.checked) $("#supplementReflectionText").focus();
  };
  supplement.onsubmit = async (event) => {
    event.preventDefault();
    const attempt = lookup;
    if (!attempt?.result?.scoresReady || attempt.saving || !confirmation.checked) return;
    const { authorization, record } = attempt.result;
    const reflection = $("#supplementReflectionText").value.trim();
    if (!reflection) {
      supplementStatus.textContent = "請完成學習反思。";
      return;
    }
    attempt.saving = true;
    const button = supplement.querySelector("button");
    button.disabled = true;
    confirmation.disabled = true;
    supplementStatus.textContent = "正在提交反思……";
    try {
      const result = await cloudSync.submitReflection(authorization, record.id, reflection);
      if (attempt !== lookup) return;
      if (result.id !== record.id || !Number.isFinite(Date.parse(result.reflectionSubmittedAt)) ||
          typeof result.reflection !== "string" || !result.reflection.trim())
        throw Error("Invalid reflection receipt");
      record.reflectionSubmittedAt = result.reflectionSubmittedAt;
      record.form.reflection = result.reflection;
      confirmation.checked = false;
      supplement.reset();
      supplement.hidden = true;
      showReview(attempt.result);
      $("#reflectionCompletion").scrollIntoView({ block: "center" });
    } catch (error) {
      if (attempt !== lookup) return;
      supplementStatus.textContent = ["REFLECTION_REVIEW_AGAIN", "REFLECTION_VERIFY_FAILED"].includes(error.code)
        ? "紀錄或驗證已更新。請返回核對並重新驗證。"
        : "暫未確認儲存。反思仍在輸入欄，可以重試。";
    } finally {
      attempt.saving = false;
      button.disabled = false;
      confirmation.disabled = false;
    }
  };
})();
