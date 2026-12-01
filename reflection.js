"use strict";

(() => {
  const dialog = $("#reflectionDialog");
  const review = $("#reflectionReview");
  const pendingLearning = $("#reflectionPendingLearning");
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
      ? "評分資料未齊。現時顯示暫選紀錄，你可以先提交反思，待評分同步後核對。"
      : Number.isFinite(score) ? "已按最高分選出紀錄。" : "所有紀錄已確認未評分，已選出最近一次遞交。";
    const completed = complete(record);
    $("#reflectionCompletion").hidden = !completed;
    $("#reflectionConfirmation").hidden = completed || !scoresReady;
    lookup.result = result;
    lookup.pending = !scoresReady;
    prepareSupplement(record.experimentVersion, !completed && lookup.pending);
    lookupStatus.textContent = "";
    review.hidden = false;
    dialog.scrollTop = 0;
    $("#reflectionTitle").setAttribute("tabindex", "-1");
    $("#reflectionTitle").focus();
  }

  function prepareSupplement(version, open) {
    $('label[for="supplementReflectionText"]').textContent = version >= 19 ? REFLECTION_PROMPT : LEGACY_REFLECTION_PROMPT;
    $("#supplementReflectionContext").innerHTML = reflectionContext();
    supplement.hidden = !open;
  }

  function showPending() {
    lookup.pending = true;
    lookupStatus.textContent = "你可以直接提交反思。與原紀錄配對後，反思會加入同一份紀錄。";
    pendingLearning.innerHTML = `<article class="vl3-card"><h3>學習重點</h3>${learningPointsHTML()}${mechanismSVG()}${phototropismFlowHTML()}</article>`;
    pendingLearning.hidden = false;
    prepareSupplement(EXPERIMENT_VERSION, true);
  }

  function back() {
    lookup = null;
    supplement.reset();
    supplement.hidden = true;
    supplementStatus.textContent = "";
    review.hidden = true;
    pendingLearning.hidden = true;
    pendingLearning.replaceChildren();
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
    if (!profile.name && !profile.classInfo && !profile.email) return;
    lookup = { profile, requestId: crypto.randomUUID() };
    const attempt = lookup;
    $("#profileDialog").close();
    lookupStatus.textContent = "正在核對資料……";
    dialog.showModal();
    try {
      const result = await cloudSync.startReflection(profile);
      if (attempt !== lookup) return;
      if (result.mode === "original") showReview(result);
      else showPending();
    } catch {
      if (attempt === lookup) showPending();
    }
  };
  $("#reflectionBack").onclick = back;
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    back();
  });
  confirmation.onchange = () => {
    supplement.hidden = !confirmation.checked;
    if (confirmation.checked) $("#supplementReflectionText").focus();
  };
  supplement.onsubmit = async (event) => {
    event.preventDefault();
    const attempt = lookup;
    if (!attempt || attempt.saving || (!attempt.pending && !confirmation.checked)) return;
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
      if (attempt.pending) {
        const result = await cloudSync.saveReflectionRequest(attempt.requestId, attempt.profile, reflection);
        if (attempt !== lookup) return;
        if (result.id !== attempt.requestId) throw Error("Invalid reflection receipt");
        supplement.reset();
        supplement.hidden = true;
        lookupStatus.textContent = "已收到反思，待核對原提交紀錄。";
        lookupStatus.scrollIntoView({ block: "center" });
        return;
      }
      const { authorization, record } = attempt.result;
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
      supplementStatus.textContent = error.code === "REFLECTION_REVIEW_AGAIN"
        ? "紀錄已更新。請返回核對資料後再試。"
        : "暫未確認儲存。反思仍在輸入欄，可以重試。";
    } finally {
      attempt.saving = false;
      button.disabled = false;
      confirmation.disabled = false;
    }
  };
})();

const reflectionInbox = $("#reflectionInbox");
let reflectionInboxGeneration = 0;
function setReflectionInboxAccess(allowed) {
  reflectionInboxGeneration++;
  reflectionInbox.hidden = !allowed;
  $("#reflectionInboxStatus").textContent = "";
  $("#reflectionRequests").replaceChildren();
}

async function loadReflectionRequests() {
  if (reflectionInbox.hidden) return;
  const generation = ++reflectionInboxGeneration;
  const status = $("#reflectionInboxStatus"), list = $("#reflectionRequests");
  list.replaceChildren();
  status.textContent = "正在讀取待核對反思……";
  try {
    const { requests } = await cloudSync.listReflectionRequests();
    if (generation !== reflectionInboxGeneration) return;
    status.textContent = requests.length ? "請先核對學生資料，再選擇原提交紀錄。" : "暫無待核對反思。";
    for (const request of requests) {
      const article = document.createElement("article");
      article.className = "vl3-card";
      article.innerHTML = `<p data-student-text>${esc(Object.values(request.profile).filter(Boolean).join("｜"))}</p>
        <p class="pending-reflection-text" data-student-text>${esc(request.reflection)}</p>`;
      const eligible = request.candidates.filter(candidate => candidate.scoresReady && !candidate.completed);
      if (!eligible.length) {
        const message = document.createElement("p");
        message.textContent = "暫時未有可更新的原提交。請核對學生資料及評分。";
        article.append(message);
        list.append(article);
        continue;
      }
      const select = document.createElement("select");
      select.setAttribute("aria-label", "原提交紀錄");
      select.append(new Option("選擇原提交紀錄", ""));
      for (const choice of eligible) {
        const { name, classInfo, email } = choice.profile;
        const at = teacherUpdateFormat.format(new Date(choice.submittedAt));
        const option = new Option([name, classInfo, email, at].join("｜"), choice.id);
        option.setAttribute("data-student-text", "");
        select.append(option);
      }
      const apply = document.createElement("button");
      apply.type = "button";
      apply.className = "secondary";
      apply.textContent = "加入原提交紀錄";
      apply.disabled = true;
      select.onchange = () => { apply.disabled = !select.value; };
      apply.onclick = async () => {
        select.disabled = true;
        apply.disabled = true;
        try {
          await cloudSync.applyReflectionRequest(request.id, select.value);
          if (generation !== reflectionInboxGeneration) return;
          article.remove();
          status.textContent = "已將反思加入原提交紀錄。";
        } catch (error) {
          if (generation !== reflectionInboxGeneration) return;
          status.textContent = error.message;
          select.disabled = false;
          apply.disabled = false;
        }
      };
      article.append(select, apply);
      list.append(article);
    }
    VL3Language.translateTree(reflectionInbox);
  } catch (error) {
    if (generation === reflectionInboxGeneration) status.textContent = error.message;
  }
}
$("#reviewReflectionRequests").onclick = loadReflectionRequests;
