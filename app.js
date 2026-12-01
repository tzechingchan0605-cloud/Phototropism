"use strict";
const MODULE_ID = "VL_BIO_PHOTOTROPISM";
const EXPERIMENT_VERSION = 19;
const CURRENT_KEY = "phototropismLab.current.v1",
  RECORDS_KEY = "phototropismLab.records.v1";
const TEACHER_EMAIL = "tzechingchan0605@gmail.com";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const clone = (v) => structuredClone(v);
const GROUPS = {
  A: { label: "不遮光", bend: true },
  B: { label: "頂端遮光", bend: false },
  C: { label: "切去頂端", bend: false },
  D: { label: "頂端以下位置遮光", bend: true },
};
const MAIN_IDS = ["A", "B", "D"];
// Stored IDs remain stable so existing records keep their original meaning.
function sampleName(id, record) {
  if (!record || record.experimentVersion >= 6)
    return { C: "D", D: "C" }[id] || id;
  return id;
}
const MAIN_GROUPS = Object.fromEntries(MAIN_IDS.map((id) => [id, GROUPS[id]]));
// Preserve the meaning and scoring of records from the original transparent-cap experiment.
const LEGACY_GROUPS = { ...GROUPS, C: { label: "頂端透明罩", bend: true } };
function groupDefinitions(record) {
  return threeStage(record)
    ? MAIN_GROUPS
    : record.experimentVersion >= 2
      ? GROUPS
      : LEGACY_GROUPS;
}
function comparisonAnswer(record) {
  return record.experimentVersion >= 2 ? "tipRole" : "light";
}
function limitationText(record) {
  if (record.experimentVersion >= 6) return "";
  if (threeStage(record))
    return answerOption("qLimit", record.form.qLimit, record);
  if (newExperiment(record))
    return (
      {
        indirect:
          "切頂也移除其他組織並造成傷口；遮光比較須假設溫度及機械限制受到控制，不能確定頂端只負責感光。",
        proof: "只要切頂組不彎曲，就能確定頂端只負責感光。",
      }[record.form.qLimit] || ""
    );
  if (record.experimentVersion >= 2)
    return (
      {
        indirect:
          "只比較處理方法與彎曲反應，不能單靠這些觀察確定內部作用機制。",
        proof: "只要看到彎曲，就能完全確定胚芽鞘內部的作用機制。",
      }[record.form.qLimit] || ""
    );
  return (
    { indirect: "沒有直接量度生長素。", proof: "彎曲直接證明生長素濃度。" }[
      record.form.qLimit
    ] || ""
  );
}
function comparisonText(record) {
  if (record.experimentVersion >= 2)
    return (
      {
        tipRole: "頂端對向光彎曲起重要作用。",
        noEffect: "切去頂端不影響向光彎曲。",
      }[record.form.qCap] || ""
    );
  return (
    {
      light: "頂端是否受光會影響向光彎曲。",
      cap: "只要頂端套有罩子，就不會向光彎曲。",
    }[record.form.qCap] || ""
  );
}
const OUTCOMES = { bend: "仍向光彎曲", straight: "沒有明顯向光彎曲" };
const VARIABLES = [
  "遮光處理",
  "胚芽鞘的彎曲反應",
  "光源方向及光強度",
  "胚芽鞘種類、初始高度及生長階段",
  "照射時間",
  "溫度及供水條件",
];
const VERSION5_VARIABLES = [...VARIABLES];
VERSION5_VARIABLES[1] = "胚芽鞘的延長及彎曲反應";
const PREVIOUS_VARIABLES = [
  "遮光處理／部位或頂端是否存在",
  ...VERSION5_VARIABLES.slice(1),
];
function variableDefinitions(record) {
  return record.experimentVersion >= 6 ? VARIABLES : threeStage(record) ? VERSION5_VARIABLES : PREVIOUS_VARIABLES;
}
// Display order is independent of the stable IDs stored in student records.
const VARIABLE_DISPLAY_ORDER = [4, 1, 2, 3, 0, 5];
const EXPECTED = { iv: [0], dv: [1], cv: [2, 3, 4, 5] };
const LEGACY_ASSUMPTIONS = [
  ["similar", "胚芽鞘種類、初始高度及生長階段相近。", true],
  ["different", "各組可使用不同溫度及供水條件。", false],
  ["free", "罩子及套筒不限制胚芽鞘生長。", true],
  ["light", "各組使用相同方向、強度及照射時間的單側光照。", true],
];
const ASSUMPTIONS = [
  ["similar", "各胚芽鞘的初始生長狀況相近。", true],
  ["free", "遮光帽及遮光套不限制胚芽鞘延長或彎曲。", true],
  ["temperature", "各處理不會令裝置溫度明顯不同。", true],
  ["size", "植物種類相同便毋須控制初始大小。", false],
];
const FIELDS = [
  "observation",
  "hypothesisPart",
  "hypothesisOutcome",
  "reason",
  "controlPlan",
  "setupDescription",
  "qTip",
  "qCap",
  "qBelow",
  "reflection",
  ...NEW_FIELDS,
  ...TIP_FIELDS,
];
const ANSWERS = {
  qTip: "tip",
  qCap: "tipRole",
  qBelow: "bend",
  qLimit: "indirect",
};
let state,
  running = false,
  hasRun = false,
  drawMade = false,
  drawing = false,
  runGeneration = 0,
  lastActive = Date.now(),
  timingVisible = !document.hidden,
  persistenceOK = true,
  allowUnload = false;
let sharedRecords = [],
  dashboardGeneration = 0;
const storageErrors = new Set();
let cloudSync;
let toastTimer;
function fresh(profile = null) {
  return {
    moduleId: MODULE_ID,
    schemaVersion: 1,
    experimentVersion: EXPERIMENT_VERSION,
    id: crypto.randomUUID(),
    profile,
    createdAt: new Date().toISOString(),
    savedAt: null,
    phase: 1,
    unlocked: 1,
    form: Object.fromEntries(FIELDS.map((f) => [f, ""])),
    variables: { iv: [], dv: [], cv: [] },
    assumptions: [],
    setup: { saved: false, method: "", image: "", description: "" },
    initialDesign: null,
    observations: {},
    firstObservations: null,
    firstObservationsAt: null,
    finalAnswers: null,
    tipInquiry: freshTipInquiry(),
    extension: {
      unlocked: false,
      hasRun: false,
      initialPrediction: null,
      firstReadings: null,
      readings: {},
      firstGraph: null,
      graph: {},
      graphSaved: false,
    },
    submittedAt: null,
    reflectionSubmittedAt: null,
    events: [],
    phaseDurations: { 1: 0, 2: 0, 3: 0, 4: 0 },
  };
}
function teacher() {
  return state?.profile?.email === TEACHER_EMAIL;
}
function message(text) {
  $("#status").textContent = text;
  const toast = $("#toast");
  toast.textContent = text;
  toast.classList.toggle("show", !!text);
  clearTimeout(toastTimer);
  if (text) toastTimer = setTimeout(() => toast.classList.remove("show"), 6500);
}
function firstEmptyField(ids) {
  const id = ids.find((id) => !$("#" + id).value.trim());
  if (id === "extPosition") return "#extPosition-position";
  return id ? "#" + id : null;
}
function remind(text, selector) {
  message(text);
  const target = selector && $(selector);
  if (!target) return;
  target.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  const control = target.matches("input,textarea,select,button")
    ? target
    : target.querySelector(
        "input:not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)",
      );
  control?.focus({ preventScroll: true });
}
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    storageErrors.add(key);
    return fallback;
  }
}
function valid(r) {
  return (
    !!r &&
    r.moduleId === MODULE_ID &&
    r.schemaVersion === 1 &&
    typeof r.id === "string" &&
    r.profile &&
    typeof r.profile.name === "string" &&
    typeof r.profile.classInfo === "string" &&
    typeof r.profile.email === "string" &&
    r.form &&
    FIELDS.filter(
      (f) =>
        (!Object.hasOwn(EXT_CLOZE_ANSWERS, f) || r.experimentVersion >= 16) &&
        (!NEW_FIELDS.includes(f) || newExperiment(r)) &&
        (!TIP_FIELDS.includes(f) || threeStage(r)),
    ).every((f) => typeof r.form[f] === "string") &&
    (!(r.experimentVersion >= 13 && r.experimentVersion < 17) ||
      typeof r.form.extLightInference === "string") &&
    r.variables &&
    ["iv", "dv", "cv"].every((g) => Array.isArray(r.variables[g])) &&
    Array.isArray(r.assumptions) &&
    Array.isArray(r.events) &&
    r.setup &&
    r.observations &&
    r.phaseDurations &&
    (!newExperiment(r) ||
      (r.extension && r.extension.readings && r.extension.graph)) &&
    (!threeStage(r) ||
      (r.tipInquiry &&
        r.tipInquiry.observations &&
        typeof r.tipInquiry.hasRun === "boolean")) &&
    (!r.initialDesign ||
      (r.initialDesign.form && typeof r.initialDesign.form.reason === "string"))
  );
}
function records() {
  const r = readJSON(RECORDS_KEY, []);
  if (storageErrors.has(RECORDS_KEY) || !Array.isArray(r))
    throw Error("本機學生紀錄損壞，原資料已保留，未以空紀錄覆寫");
  if (r.some((record) => !valid(record))) {
    storageErrors.add(RECORDS_KEY);
    throw Error("本機紀錄包含不完整資料，原值保留，未以部分資料覆寫");
  }
  return r;
}
function accountTime() {
  const now = Date.now();
  if (state?.profile && timingVisible && !teacher())
    state.phaseDurations[state.phase] += (now - lastActive) / 1000;
  lastActive = now;
}
function readForm() {
  if (!state.submittedAt)
    FIELDS.filter((f) => f !== "reflection").forEach(
      (f) => (state.form[f] = $("#" + f).value),
    );
  if (!state.reflectionSubmittedAt)
    state.form.reflection = $("#reflection").value;
}
function save() {
  if (!state?.profile || teacher()) return;
  accountTime();
  readForm();
  state.savedAt = new Date(
    Math.max(Date.now(), (Date.parse(state.savedAt) || 0) + 1),
  ).toISOString();
  try {
    const rows = records().filter((r) => r.id !== state.id);
    rows.push(clone(state));
    localStorage.setItem(RECORDS_KEY, JSON.stringify(rows));
    if (!storageErrors.has(CURRENT_KEY))
      localStorage.setItem(CURRENT_KEY, JSON.stringify(state));
    persistenceOK = true;
  } catch {
    persistenceOK = false;
    message("瀏覽器未能儲存紀錄。請下載紀錄備份，避免關閉後遺失。");
  }
  queueSync(state);
}
function log(type, detail = {}) {
  if (!state?.profile || teacher()) return;
  state.events.push({
    at: new Date().toISOString(),
    phase: state.phase,
    type,
    detail: clone(detail),
  });
  save();
}
function phase(n) {
  if (n > state.unlocked) return;
  accountTime();
  state.phase = n;
  $$(".phase").forEach((el) =>
    el.classList.toggle("active", el.id === "phase-" + n),
  );
  $$("[data-phase]").forEach((b) => {
    b.classList.toggle("active", +b.dataset.phase === n);
    b.disabled = +b.dataset.phase > state.unlocked;
    b.setAttribute("aria-current", +b.dataset.phase === n ? "step" : "false");
  });
  if (n === 4) renderEvidence();
  log("phase_opened", { phase: n });
  window.scrollTo({ top: 0, behavior: scrollBehavior() });
}
function hypothesis(form, version = state?.experimentVersion) {
  if (version >= 3) {
    // Preserve the sentence used by previous free-text investigations.
    const condition = Object.hasOwn(form, "initialIdea")
      ? "即使下部仍然受光"
      : "而其他部位仍然受光";
    return `若胚芽鞘${form.hypothesisPart || "【未選擇部位】"}被遮光，${condition}，胚芽鞘將會${OUTCOMES[form.hypothesisOutcome] || "【未選擇反應】"}。`;
  }
  return `若胚芽鞘的${form.hypothesisPart === "tip" ? "頂端" : form.hypothesisPart === "below" ? "頂端以下位置" : "【未選擇部位】"}被遮光，而其他部位仍然受光，胚芽鞘將會${OUTCOMES[form.hypothesisOutcome] || "【未選擇反應】"}。`;
}
function seedling(id, progress = 0) {
  const p = Math.max(0, Math.min(1, progress));
  const bent = GROUPS[id].bend;
  // An intact tip supports elongation; the decapitated model has no obvious elongation.
  const tipX = 130 + (bent ? 55 * p : 0);
  const tipY = id === "C" ? 130 : 110 - 32 * p;
  const jointY = 158 - (bent ? 8 * p : 0);
  const stem = `M130 207 L130 ${jointY} C130 ${jointY - 34} ${130 + (bent ? 15 * p : 0)} ${tipY + 17} ${tipX} ${tipY}`;
  let cover = "";
  if (id === "B")
    cover = `<path d="M${tipX - 13} ${tipY + 23}V${tipY - 8}Q${tipX} ${tipY - 22} ${tipX + 13} ${tipY - 8}V${tipY + 23}Z" fill="#344a50" stroke="#15333b" stroke-width="2"/>`;
  if (id === "C")
    cover = `<path data-cut-surface="true" d="M122 ${tipY}H138" stroke="#d6eaba" stroke-width="4" stroke-linecap="butt"/>`;
  if (id === "D") {
    const endX = 130 + 39 * p,
      endY = tipY + 13;
    const sleeve = `M130 205 L130 ${jointY} C130 ${jointY - 31} ${130 + 12 * p} ${endY + 14} ${endX} ${endY}`;
    cover = `<path data-sleeve="true" d="${sleeve}" fill="none" stroke="#15333b" stroke-width="26" stroke-linecap="butt"/><path d="${sleeve}" fill="none" stroke="#344a50" stroke-width="22" stroke-linecap="butt"/>`;
  }
  const description = `${sampleName(id)} 組：${GROUPS[id].label}，${p === 1 ? (id === "C" ? "沒有明顯延長，沒有明顯彎曲" : bent ? "下部保持直立，上部向光彎曲並延長" : "保持直立並延長") : "開始時"}`;
  return `<svg class="seedling" viewBox="0 0 270 260" role="img" aria-label="${description}" xmlns="http://www.w3.org/2000/svg">
    <g transform="translate(270 0) scale(-1 1)"><path d="M235 46L157 27L157 145L235 100Z" fill="#f9d779" opacity=".2"/><rect x="232" y="45" width="17" height="55" rx="5" fill="#f3b946"/><path d="M236 100V222M219 223H253" stroke="#658087" stroke-width="5"/><path d="M221 69H203M208 64L203 69L208 74" stroke="#c28c1a" stroke-width="2" fill="none"/>
    <path data-stem="${id}" d="${stem}" fill="none" stroke="#59a16a" stroke-width="13" stroke-linecap="${id === "C" ? "butt" : "round"}"/><path d="${stem}" fill="none" stroke="#a1d38a" stroke-width="4" stroke-linecap="${id === "C" ? "butt" : "round"}"/>${cover}</g><text x="40" y="30" text-anchor="middle" fill="#9c731d" font-size="13">光源</text>
    <rect x="83" y="205" width="95" height="16" rx="5" fill="#af7851"/><path d="M91 221L103 250H158L170 221" fill="#d6a878"/><text x="130" y="258" text-anchor="middle" fill="#658087" font-size="11">${p === 0 ? "開始時" : p === 1 ? "生長後" : "生長中"}</text>
  </svg>`;
}
// The opening scene uses window light and keeps the lower stem upright.
function windowSeedling(after = false) {
  const stem = after
    ? "M100 207 L100 140 C100 110 123 89 156 78"
    : "M100 207 L100 90";
  const description = after ? "窗邊胚芽鞘：24小時後" : "窗邊胚芽鞘：開始時";
  return `<svg class="window-seedling" viewBox="0 0 260 270" role="img" aria-label="${description}" xmlns="http://www.w3.org/2000/svg">
    <rect x="5" y="5" width="250" height="255" rx="16" fill="#f4f8f1"/>
    <path d="M210 65 L58 38 L58 181 L210 172 Z" fill="#f9d779" opacity=".24"/>
    <rect x="205" y="45" width="43" height="132" rx="3" fill="#cfeef3" stroke="#7dadae" stroke-width="5"/>
    <circle cx="231" cy="67" r="10" fill="#f6c45d"/>
    <path d="M226 46V176M207 110H247" stroke="#7dadae" stroke-width="4"/>
    <path d="M199 181H253" stroke="#87ada7" stroke-width="7" stroke-linecap="round"/>
    <path d="M191 98H171M177 92L171 98L177 104" stroke="#c28c1a" stroke-width="2" fill="none"/>
    <path data-stem="${after ? "after" : "before"}" d="${stem}" fill="none" stroke="#59a16a" stroke-width="13" stroke-linecap="round"/>
    <path d="${stem}" fill="none" stroke="#a1d38a" stroke-width="4" stroke-linecap="round"/>
    <path d="M28 249H248" stroke="#d5e1d5" stroke-width="2"/>
    <rect x="60" y="205" width="80" height="14" rx="5" fill="#af7851"/>
    <path d="M66 219L77 248H123L134 219" fill="#d6a878"/>
  </svg>`;
}
function contextComparison() {
  return `<div class="context-comparison">
    <figure class="context-frame">${windowSeedling(false)}</figure>
    <div class="context-transition"><span>24小時後</span><svg viewBox="0 0 64 26" aria-hidden="true"><path d="M3 13H57M45 3L57 13L45 23" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
    <figure class="context-frame">${windowSeedling(true)}</figure>
  </div><p class="context-timing-note muted">生長變化示意；24小時為情境設定。</p>`;
}
function reflectionContext() {
  return `<figure class="reflection-context">${windowSeedling(true)}<figcaption>24小時後</figcaption></figure>`;
}
function renderBench(p = 0) {
  $("#bench").innerHTML = MAIN_IDS.map(
    (id) =>
      `<article class="specimen"><h3>${sampleName(id)} · ${GROUPS[id].label}</h3><div id="plant-${id}">${seedling(id, p)}</div>${selectHTML("obs-" + id, DIRECTIONS, state.observations[id]?.direction, "彎曲方向")}</article>`,
  ).join("");
  MAIN_IDS.forEach((id) =>
    ["obs"].forEach(
      (k) =>
        ($("#" + k + "-" + id).onchange = () =>
          log("observation_selected", {
            group: id,
            field: k,
            value: $("#" + k + "-" + id).value,
          })),
    ),
  );
  $$("#bench select").forEach(
    (el) => (el.disabled = !hasRun || !!state.submittedAt || running),
  );
}
function renderVariables() {
  $("#variableChoices").innerHTML = [
    ["iv", "自變量", "主動改變的因素"],
    ["dv", "因變量", "量度或觀察的結果"],
    ["cv", "控制變量", "保持不變的因素"],
  ]
    .map(
      ([key, label, description]) =>
        `<fieldset class="variable-group"><legend>${label}<span>（${description}）</span></legend><div class="variable-pills">${VARIABLE_DISPLAY_ORDER.map((i) => `<label class="variable-pill"><input type="checkbox" data-variable="${key}" value="${i}"><span>${VARIABLES[i]}</span></label>`).join("")}</div></fieldset>`,
    )
    .join("");
  $$("[data-variable]").forEach(
    (el) =>
      (el.onchange = () => {
        state.variables[el.dataset.variable] = $$(
          `[data-variable="${el.dataset.variable}"]:checked`,
        ).map((x) => +x.value);
        log("variable_changed", {
          group: el.dataset.variable,
          values: state.variables[el.dataset.variable],
        });
      }),
  );
  $("#assumptions").innerHTML = ASSUMPTIONS.map(
    ([id, text]) =>
      `<label><input type="checkbox" data-assumption="${id}"> ${text}</label>`,
  ).join("");
  $$("[data-assumption]").forEach(
    (el) =>
      (el.onchange = () => {
        state.assumptions = $$("[data-assumption]:checked").map(
          (x) => x.dataset.assumption,
        );
        log("assumptions_changed", { values: state.assumptions });
      }),
  );
}
function designMissing() {
  readForm();
  const missing = [];
  if (
    !state.form.hypothesisPart.trim() ||
    !state.form.hypothesisOutcome ||
    !state.form.reason.trim()
  )
    missing.push("假說部位、預期反應及理由");
  if (!["iv", "dv", "cv"].every((k) => state.variables[k].length))
    missing.push("三類變量");
  if (!state.assumptions.length) missing.push("實驗前提");
  if (!state.form.controlPlan.trim()) missing.push("對照組設計");
  if (!state.setup.saved) missing.push("已儲存的裝置設計");
  return missing;
}
function tableHTML(obs, groups = MAIN_GROUPS, record) {
  return `<div class="table-wrap"><table class="vl3-table"><thead><tr><th>組別</th><th>處理</th><th>我的觀察</th></tr></thead><tbody>${Object.entries(
    groups,
  )
    .map(
      ([id, g]) =>
        `<tr><td>${sampleName(id, record)}</td><td>${g.label}</td><td>${esc(mainObservationText(obs[id]))}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}
function renderEvidence() {
  $("#evidenceTable").innerHTML = tableHTML(state.observations);
  $("#observationTable").innerHTML = Object.entries(MAIN_GROUPS)
    .map(
      ([id, g]) =>
        `<tr><td>${sampleName(id)}</td><td>${g.label}</td><td>${esc(mainObservationText(state.observations[id]))}</td></tr>`,
    )
    .join("");
}
function complete(r = state) {
  return (
    !!r.submittedAt && !!r.reflectionSubmittedAt && !!r.form.reflection.trim()
  );
}
function applyLock() {
  const locked = !!state.submittedAt;
  $$(
    "#phase-1 input,#phase-1 textarea,#phase-2 input,#phase-2 textarea,#phase-2 select,#phase-2 button,#phase-3 select,#phase-3 button,#conclusionForm textarea,#conclusionForm select,#conclusionForm button,#submitInvestigation",
  ).forEach((el) => {
    if (!el.dataset.back) el.disabled = locked;
  });
  $("#recordData").disabled = locked || !hasRun || running;
  $("#runExperiment").disabled = locked || running;
  $$("#bench select").forEach(
    (el) => (el.disabled = locked || !hasRun || running),
  );
  $("#setupCanvas").setAttribute("aria-disabled", String(locked));
  $("#learningReveal").hidden = !locked;
  lockTipInquiry();
  lockExtension();
  $('label[for="reflection"]').textContent = state.experimentVersion >= 19 ? REFLECTION_PROMPT : LEGACY_REFLECTION_PROMPT;
  $("#reflection").disabled = complete();
  $("#saveReflection").disabled = !locked || complete();
  $("#downloadPDF").disabled = !complete();
  $("#reflectionStatus").textContent = complete()
    ? "學習反思已提交，可以列印／儲存 PDF。"
    : "提交反思後，才可列印／儲存 PDF。";
}
function saveSetup(method, image = "") {
  readForm();
  state.setup = {
    saved: true,
    method,
    image,
    description: state.form.setupDescription,
  };
  $("#setupStatus").textContent = "裝置設計已儲存。";
  log("setup_saved", { method });
}
let drawingTool = "pencil";
const canvas = $("#setupCanvas"),
  ctx = canvas.getContext("2d");
function resetCanvas() {
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#15333b";
  drawMade = false;
  selectDrawingTool("pencil");
}
function selectDrawingTool(tool) {
  drawingTool = tool;
  $$("[data-drawing-tool]").forEach((button) => {
    const selected = button.dataset.drawingTool === tool;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}
$$("[data-drawing-tool]").forEach(
  (button) =>
    (button.onclick = () => {
      if (!state.submittedAt) selectDrawingTool(button.dataset.drawingTool);
    }),
);
$(".upload-control").onkeydown = (e) => {
  if (["Enter", " "].includes(e.key) && !state.submittedAt) {
    e.preventDefault();
    $("#setupPhoto").click();
  }
};
function point(e) {
  const r = canvas.getBoundingClientRect();
  return [
    ((e.clientX - r.left) * canvas.width) / r.width,
    ((e.clientY - r.top) * canvas.height) / r.height,
  ];
}
canvas.onpointerdown = (e) => {
  if (state.submittedAt) return;
  canvas.setPointerCapture(e.pointerId);
  drawing = true;
  ctx.strokeStyle = drawingTool === "eraser" ? "white" : "#15333b";
  ctx.lineWidth = drawingTool === "eraser" ? 22 : 4;
  ctx.beginPath();
  ctx.moveTo(...point(e));
};
canvas.onpointermove = (e) => {
  if (!drawing || state.submittedAt) return;
  ctx.lineTo(...point(e));
  ctx.stroke();
  drawMade = true;
  state.setup.saved = false;
  $("#setupStatus").textContent = "繪圖已更新，請儲存。";
};
canvas.onpointerup = canvas.onpointercancel = () => {
  if (drawing && drawMade) log("drawing_updated");
  drawing = false;
};
$("#clearDrawing").onclick = () => {
  if (state.submittedAt) return;
  resetCanvas();
  state.setup = { saved: false, method: "", image: "", description: "" };
  $("#setupStatus").textContent = "繪圖已清除，請重新儲存設計。";
  log("setup_cleared");
};
$("#saveDrawing").onclick = () => {
  if (state.submittedAt) return;
  if (drawMade) {
    saveSetup(
      state.setup.method === "photo" ? "photo" : "drawing",
      canvas.toDataURL("image/png"),
    );
  } else if (state.setup.image) {
    saveSetup(state.setup.method, state.setup.image);
  } else if ($("#setupDescription").value.trim()) {
    saveSetup("text");
  } else {
    remind("請先繪畫裝置，或改用文字設計。", "#setupCanvas");
  }
};
$("#setupPhoto").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f || state.submittedAt) return;
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
    f.size > 5e6
  )
    return message("請選擇 5 MB 以下的 PNG、JPEG 或 WebP 圖片。");
  try {
    const bitmap = await createImageBitmap(f);
    resetCanvas();
    const scale = Math.min(
      canvas.width / bitmap.width,
      canvas.height / bitmap.height,
    );
    ctx.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
    bitmap.close();
    drawMade = true;
    saveSetup("photo", canvas.toDataURL("image/jpeg", 0.72));
  } catch {
    message("無法讀取這張圖片，請換一個檔案。");
  }
};
initTipInquiry();
initExtension();
FIELDS.forEach((f) =>
  $("#" + f).addEventListener("input", () => {
    if (
      (state.submittedAt && f !== "reflection") ||
      (state.reflectionSubmittedAt && f === "reflection")
    )
      return;
    if (f === "setupDescription") {
      state.setup.saved = false;
      $("#setupStatus").textContent = "文字設計已更新，請儲存。";
    }
    state.form[f] = $("#" + f).value;
    log("answer_changed", { field: f, value: state.form[f] });
  }),
);
$("#toDesign").onclick = () => {
  readForm();
  if (!state.form.observation.trim())
    return remind("請先完成初步觀察。", "#observation");
  state.unlocked = Math.max(state.unlocked, 2);
  phase(2);
  message("先提出你的預測，再設計公平的比較。");
};
$("#toExperiment").onclick = () => {
  const missing = designMissing();
  if (missing.length) {
    const target =
      firstEmptyField(["hypothesisPart", "hypothesisOutcome", "reason"]) ||
      ["iv", "dv", "cv"]
        .filter((key) => !state.variables[key].length)
        .map((key) => `[data-variable="${key}"]`)[0] ||
      (!state.assumptions.length && "#assumptions") ||
      (!state.form.controlPlan.trim() && "#controlPlan") ||
      ".setup-card";
    return remind("請完成：" + missing.join("、"), target);
  }
  if (!state.initialDesign)
    state.initialDesign = {
      at: new Date().toISOString(),
      hypothesisText: hypothesis(state.form),
      form: clone(state.form),
      variables: clone(state.variables),
      assumptions: clone(state.assumptions),
      setup: clone(state.setup),
    };
  state.unlocked = Math.max(state.unlocked, 3);
  log("design_confirmed", { initialDesign: state.initialDesign });
  phase(3);
  message("原始假說及理由已固定保存。請觀察三組胚芽鞘。");
};
$("#runExperiment").onclick = () => {
  if (running || state.submittedAt) return;
  running = true;
  hasRun = false;
  const generation = ++runGeneration;
  renderBench(0);
  $("#bench").scrollIntoView({
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    block: "start",
  });
  applyLock();
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 2400;
  const start = performance.now();
  $("#runStatus").textContent = "生長中（加速模型）";
  log("experiment_started");
  const frame = (now) => {
    if (generation !== runGeneration) return;
    const p = duration ? Math.min(1, (now - start) / duration) : 1;
    MAIN_IDS.forEach((id) => ($("#plant-" + id).innerHTML = seedling(id, p)));
    if (p < 1) requestAnimationFrame(frame);
    else {
      running = false;
      hasRun = true;
      $("#runStatus").textContent = "生長完成，請自行選擇各組觀察";
      applyLock();
      log("experiment_completed");
    }
  };
  requestAnimationFrame(frame);
};
$("#recordData").onclick = () => {
  if (!hasRun || running || state.submittedAt) return;
  const obs = Object.fromEntries(
    MAIN_IDS.map((id) => [
      id,
      {
        direction: $("#obs-" + id).value,
      },
    ]),
  );
  if (Object.values(obs).some((v) => !mainObservationComplete(v)))
    return remind(
      "請先選擇三組的彎曲方向。",
      firstEmptyField(
        MAIN_IDS.flatMap((id) => [
          "obs-" + id,
        ]),
      ),
    );
  if (!state.firstObservations) {
    state.firstObservations = clone(obs);
    state.firstObservationsAt = new Date().toISOString();
  }
  state.observations = obs;
  renderEvidence();
  log("observations_recorded", { observations: obs });
  message("三組觀察已記錄。你可以再次實驗，或進入分析。");
};
$("#toAnalysis").onclick = () => {
  if (!MAIN_IDS.every((id) => mainObservationComplete(state.observations[id])))
    return remind(
      "請先記錄全部三組的觀察。",
      hasRun ? "#recordData" : "#runExperiment",
    );
  state.unlocked = 4;
  phase(4);
  message("請引用你記錄的組別比較，完成結論。");
};
$("#submitInvestigation").onclick = () => {
  readForm();
  if (
    !Object.keys(MAIN_ANSWERS).every((k) => state.form[k])
  )
    return remind(
      "請完成主探究三項推論。",
      firstEmptyField(Object.keys(MAIN_ANSWERS)),
    );
  const tipIncomplete = tipMissing();
  if (tipIncomplete.length)
    return remind("請完成：" + tipIncomplete.join("、"), tipReminderTarget());
  const missing = extensionMissing();
  if (missing.length) {
    const target = !state.extension.unlocked
      ? "#toAgar"
      : !state.extension.initialPrediction
        ? firstEmptyField(["extPrediction", "extReason"]) ||
          "#runExtension"
        : !EXT_IDS.every((id) => state.extension.readings[id])
          ? "#extensionResults"
          : firstEmptyField(Object.keys(EXT_ANSWERS));
    return remind("請完成：" + missing.join("、"), target);
  }
  if (running || tipRunning || extensionRunning)
    return message("請等待實驗完成。");
  if (state.submittedAt) return;
  if (
    !confirm(
      VL3Language.t(
        "遞交後主探究及兩段延伸答案不能修改；仍可填寫反思。確定遞交？",
      ),
    )
  )
    return;
  state.submittedAt = new Date().toISOString();
  state.finalAnswers = {
    at: state.submittedAt,
    form: clone(state.form),
    observations: clone(state.observations),
    setup: clone(state.setup),
    variables: clone(state.variables),
    assumptions: clone(state.assumptions),
    tipInquiry: clone(state.tipInquiry),
    extension: clone(state.extension),
  };
  log("investigation_submitted", {
    form: state.form,
    observations: state.observations,
  });
  applyLock();
  message("探究答案已鎖定。請閱讀學習重點，然後解釋情境圖。");
  $("#learningCard").scrollIntoView({
    block: "start",
    behavior: scrollBehavior(),
  });
};
$("#saveReflection").onclick = () => {
  if (!state.submittedAt || state.reflectionSubmittedAt) return;
  if (!$("#reflection").value.trim())
    return remind(
      "請完成學習反思。",
      firstEmptyField(["reflection"]),
    );
  state.form.reflection = $("#reflection").value;
  state.reflectionSubmittedAt = new Date().toISOString();
  log("reflection_submitted", { reflection: state.form.reflection });
  applyLock();
  message("反思已提交。請保存 PDF 或下載紀錄交給教師。");
};
$$("[data-back],[data-phase]").forEach(
  (b) => (b.onclick = () => phase(+(b.dataset.back || b.dataset.phase))),
);
function statusOf(r) {
  return complete(r) ? "已完成" : r.submittedAt ? "待提交反思" : "進行中";
}
function download(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function safeImage(s) {
  return typeof s === "string" &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)
    ? s
    : "";
}
function report(r, review = false) {
  if (newExperiment(r)) return newReport(r, review);
  const f = r.form,
    original = r.initialDesign?.form;
  const answer = (title, value) =>
    `<div class="report-block"><strong>${esc(title)}</strong><p style="white-space:pre-wrap"${["初步觀察", "原始理由", "目前理由", "對照組設計", "裝置文字設計", "我的數據解釋", "學習反思"].includes(title) && value ? " data-student-text" : ""}>${esc(value || "未回答")}</p></div>`;
  const header = `<h1>VL3 · 胚芽鞘的向光性</h1><p data-student-text>${esc(r.profile.name)}｜${esc(r.profile.classInfo)}｜${esc(r.profile.email)}</p><p>紀錄 ${esc(r.id)} · ${statusOf(r)}</p>`;
  return `${review ? "" : header}<h2>01 了解情境</h2>${answer("初步觀察", f.observation)}<h2>02 設計探究</h2>${answer("第一次實驗前固定保存的原始假說", original ? r.initialDesign.hypothesisText || hypothesis(original, r.experimentVersion) : "尚未開始實驗")}${answer("原始理由", original?.reason)}${answer("目前假說", hypothesis(f, r.experimentVersion))}${answer("目前理由", f.reason)}${variableReportHTML(r)}${answer("實驗前提", r.assumptions.map((id) => assumptionsFor(r).find((a) => a[0] === id)?.[1]).join("；"))}${answer("對照組設計", f.controlPlan)}${answer("裝置文字設計", r.setup.description)}${safeImage(r.setup.image) ? `<img src="${r.setup.image}" alt="學生裝置設計">` : ""}<h2>03 觀察紀錄</h2>${tableHTML(r.observations, groupDefinitions(r), r)}<h2>04 分析與反思</h2>${answer("感光部位", f.qTip === "tip" ? "頂端" : f.qTip === "below" ? "頂端以下位置" : "")}${answer("組別比較", comparisonText(r))}${answer("頂端以下位置遮光的反應", OUTCOMES[f.qBelow])}${answer("證據限制", limitationText(r))}${answer("我的數據解釋", f.evidence)}${review ? `<section class="report-card"><h2>學習重點</h2>${learningPointsHTML()}${mechanismSVG()}</section>` : ""}${!review || complete(r) ? answer("學習反思", f.reflection) : ""}<p>實驗模型：四組相同單側光照；動畫是典型反應示意，並非真實量度。紀錄可同步至共用資料庫。</p>`;
}
function pdfFileName(r) {
  const part = value => String(value).trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "");
  return "VL3_" + part(r.profile.classInfo) + "_" + part(r.profile.name);
}
function printRecord(r) {
  $("#printReport").innerHTML = report(r);
  VL3Language.translateTree($("#printReport"));
  const title = document.title;
  const restoreTitle = () => {
    document.title = title;
    window.removeEventListener("afterprint", restoreTitle);
  };
  window.addEventListener("afterprint", restoreTitle);
  document.title = pdfFileName(r);
  // Some browsers return before the print preview closes; keep its filename
  // until printing or cancellation finishes.
  try {
    window.print();
  } catch (error) {
    restoreTitle();
    throw error;
  }
}
$("#downloadPDF").onclick = () => {
  if (!complete()) return;
  save();
  log("pdf_print_requested");
  printRecord(state);
};
// Portable records allow students to transfer local browser data to a teacher.
const backupButton = document.createElement("button");
backupButton.id = "downloadRecord";
backupButton.hidden = true;
backupButton.className = "secondary";
backupButton.textContent = "下載學習紀錄（供教師匯入）";
$("#downloadPDF").after(backupButton);
backupButton.onclick = () => {
  save();
  download(
    new Blob(
      [JSON.stringify({ moduleId: MODULE_ID, records: [state] }, null, 2)],
      { type: "application/json" },
    ),
    "VL3_" + state.profile.classInfo + "_" + state.profile.name + ".json",
  );
};
function mergeRecords(local, remote) {
  const authoritative = new Map(remote.map(r => [r.id, r]));
  const result = new Map();
  for (const r of [...remote, ...local]) {
    if (
      !valid(r) ||
      r.profile.email.toLowerCase() === TEACHER_EMAIL ||
      r.demo ||
      r.profile.mode === "teacher-demo"
    )
      continue;
    const old = result.get(r.id);
    const cloud = authoritative.get(r.id);
    if (cloud && complete(cloud)) {
      result.set(r.id, cloud);
    } else if (!old || Date.parse(r.savedAt) > Date.parse(old.savedAt)) {
      const {grade, ...record} = r;
      result.set(r.id, cloud?.grade ? {...record, grade: cloud.grade} : record);
    }
  }
  return [...result.values()].sort((a, b) =>
    String(a.createdAt).localeCompare(String(b.createdAt)),
  );
}
function totalSeconds(r) {
  return Math.round(Object.values(r.phaseDurations).reduce((a, b) => a + b, 0));
}
const teacherUpdateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Hong_Kong",
});
function teacherRow(r, index) {
  const { mainCorrect, mainTotal, tipCorrect, tipTotal } = observationCounts(r);
  const seconds = totalSeconds(r);
  const updated = Date.parse(r.savedAt);
  const progress = complete(r) ? "complete" : r.submittedAt ? "reflection" : "active";
  return `<tr>
    <td data-student-text><strong>${esc(r.profile.name)}</strong><small>${esc(r.profile.email)}</small></td>
    <td data-student-text>${esc(r.profile.classInfo)}</td>
    <td><span class="teacher-progress" data-progress="${progress}">${statusOf(r)}</span></td>
    <td>${mainCorrect + tipCorrect} / ${mainTotal + tipTotal}</td>
    <td>${Number.isFinite(seconds) && seconds >= 0 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : "—"}</td>
    <td>${Number.isFinite(updated) ? teacherUpdateFormat.format(updated) : "—"}</td>
    <td><button type="button" class="secondary" data-report="${index}">查看紀錄</button></td>
  </tr>`;
}
const teacherReportDialog = $("#teacherReportDialog");
function viewTeacherReport(record) {
  $("#teacherReportContent").innerHTML = report(record);
  VL3Language.translateTree($("#teacherReportContent"));
  $("#printTeacherReport").onclick = () => printRecord(record);
  teacherReportDialog.showModal();
}
$("#closeTeacherReport").onclick = () => teacherReportDialog.close();
teacherReportDialog.addEventListener("close", () => {
  $("#teacherReportContent").replaceChildren();
  $("#printTeacherReport").onclick = null;
});
async function teacherDashboard(password) {
  if (!teacher()) return false;
  const generation = ++dashboardGeneration;
  $("#exportExcel").disabled = true;
  $("#importRecords").disabled = true;
  $("#gradeImportForm").hidden = true;
  setReflectionInboxAccess(false);
  $("#teacherAuthHelp").hidden = true;
  $("#teacherStatus").textContent = "正在讀取 VL3 全部雲端分頁……";
  try {
    const remote = await cloudSync.list(password);
    if (generation !== dashboardGeneration || !teacher()) return false;
    let local = [];
    try {
      local = records();
    } catch (e) {
      message(e.message);
    }
    sharedRecords = mergeRecords(local, remote);
    $("#teacherLogin").hidden = true;
    window.PaperMaterials?.setAccess(true);
    $("#exportExcel").disabled = false;
    $("#importRecords").disabled = false;
    $("#gradeImportForm").hidden = false;
    setReflectionInboxAccess(true);
    $("#teacherStatus").textContent =
      `已完整讀取 ${remote.length} 份雲端紀錄；按 ID／版本合併本機備份後共 ${sharedRecords.length} 份。匯出前會重新讀取全部雲端分頁。`;
    $("#teacherRows").innerHTML =
      sharedRecords.map(teacherRow).join("") ||
      '<tr><td colspan="7">暫無學生紀錄。</td></tr>';
    $("#teacherRows").querySelectorAll("[data-report]").forEach((button) => {
      button.onclick = () => viewTeacherReport(sharedRecords[Number(button.dataset.report)]);
    });
    return true;
  } catch (e) {
    if (generation !== dashboardGeneration) return false;
    sharedRecords = [];
    $("#teacherRows").innerHTML = "";
    $("#teacherLogin").hidden = false;
    const authError =
      [
        "TEACHER_AUTH_FAILED",
        "TEACHER_PASSWORD_NOT_CONFIGURED",
        "TEACHER_PASSWORD_SETUP_PENDING",
      ].includes(e.code) || e.message === "教師密碼不正確";
    $("#teacherAuthHelp").hidden = !authError;
    $("#teacherStatus").textContent =
      "未取得完整全班紀錄，未匯出：" +
      (e.message === "教師密碼不正確"
        ? "教師登入未通過驗證；此部署的密碼可能尚未設定，或與你預期不同。"
        : e.message);
    return false;
  }
}
$("#teacherButton").onclick = () => {
  window.PaperMaterials?.setAccess(teacher());
  teacherDashboard();
  $("#teacherDialog").showModal();
};
$("#closeTeacher").onclick = () => $("#teacherDialog").close();
$("#teacherDemo").onclick = () => {
  const profile = clone(state.profile);
  reset(profile);
  $("#teacherDialog").close();
  message("教師示範：不儲存學生紀錄、事件或評分。");
};
$("#refreshTeacher").onclick = () => teacherDashboard();
$("#teacherLogin").onsubmit = (e) => {
  e.preventDefault();
  const password = $("#teacherPassword").value;
  $("#teacherPassword").value = "";
  teacherDashboard(password);
};
$("#teacherLogout").onclick = () => {
  window.PaperMaterials?.setAccess(false);
  cloudSync.clearCredential();
  dashboardGeneration++;
  sharedRecords = [];
  $("#teacherRows").innerHTML = "";
  $("#teacherLogin").hidden = false;
  $("#exportExcel").disabled = true;
  $("#importRecords").disabled = true;
  $("#gradeImportForm").hidden = true;
  setReflectionInboxAccess(false);
  $("#gradeImportForm").reset();
  $("#gradeImportStatus").textContent = "";
  $("#teacherStatus").textContent = "教師雲端讀取已登出。";
  $("#teacherAuthHelp").hidden = true;
};
$("#importRecords").onchange = async (e) => {
  if (!teacher()) return;
  let accepted = 0,
    rejected = 0;
  try {
    const cloudRows = await cloudSync.list();
    const cloudVersions = new Map(
      cloudRows.map((r) => [r.id, Date.parse(r.savedAt)]),
    );
    const rows = records();
    for (const file of e.target.files) {
      try {
        if (file.size > 10e6) throw Error("檔案過大");
        const payload = JSON.parse(await file.text());
        if (payload.moduleId !== MODULE_ID || !Array.isArray(payload.records))
          throw Error("格式不符");
        for (const r of payload.records) {
          if (
            !valid(r) ||
            r.profile.email.toLowerCase() === TEACHER_EMAIL ||
            r.demo
          ) {
            rejected++;
            continue;
          }
          const old = rows.findIndex((x) => x.id === r.id);
          if (old < 0) rows.push(r);
          else if (Date.parse(r.savedAt) > Date.parse(rows[old].savedAt))
            rows[old] = r;
          if (
            !cloudVersions.has(r.id) ||
            cloudVersions.get(r.id) < Date.parse(r.savedAt)
          )
            cloudSync.enqueue(r);
          accepted++;
        }
      } catch {
        rejected++;
      }
    }
    localStorage.setItem(RECORDS_KEY, JSON.stringify(rows));
    await cloudSync.flush();
    $("#importStatus").textContent =
      `已處理 ${accepted} 份紀錄；${rejected} 份未匯入。相同 ID 不新增重複紀錄。`;
    await teacherDashboard();
  } catch (e) {
    $("#importStatus").textContent =
      "匯入尚未完整確認：" + e.message + "；原資料保留。";
  }
  e.target.value = "";
};
function reset(profile) {
  window.PaperMaterials?.setAccess(false);
  runGeneration++;
  running = false;
  hasRun = false;
  state = fresh(profile);
  FIELDS.forEach((f) => ($("#" + f).value = ""));
  resetTipInquiry();
  resetExtension();
  drawing = false;
  lastActive = Date.now();
  timingVisible = !document.hidden;
  $("#setupPhoto").value = "";
  $("#printReport").innerHTML = "";
  renderVariables();
  resetCanvas();
  renderBench();
  renderEvidence();
  $("#setupStatus").textContent = "";
  $("#runStatus").textContent = "等待開始";
  $("#studentName").textContent = profile?.name || "同學";
  $("#studentName").toggleAttribute("data-student-text", Boolean(profile));
  $("#teacherButton").hidden = !teacher();
  window.PaperMaterials?.setAccess(teacher());
  applyLock();
  phase(1);
  message("");
}
function showLogin() {
  save();
  reset(null);
  $("#profileForm").reset();
  $("#profileActions").hidden = true;
  $("main").inert = true;
  $("#profileDialog").showModal();
}
$("#newSession").onclick = () => {
  cloudSync.clearCredential();
  dashboardGeneration++;
  sharedRecords = [];
  $("#teacherRows").innerHTML = "";
  $("#teacherPassword").value = "";
  $("#teacherLogin").hidden = false;
  $("#teacherAuthHelp").hidden = true;
  $("#gradeImportForm").hidden = true;
  setReflectionInboxAccess(false);
  $("#gradeImportForm").reset();
  $("#gradeImportStatus").textContent = "";
  showLogin();
};
$("#profileDialog").addEventListener("cancel", (e) => e.preventDefault());
function readProfile() {
  return {
    name: $("#profileName").value.trim(),
    classInfo: $("#profileClass").value.trim(),
    email: $("#profileEmail").value.trim().toLowerCase(),
  };
}
function updateProfileActions() {
  const { name, classInfo, email } = readProfile();
  $("#profileActions").hidden = !name && !classInfo && !email;
  $("#startInvestigation").hidden = !name || !classInfo || !email;
}
$("#profileForm").addEventListener("input", updateProfileActions);
$("#profileForm").addEventListener("change", updateProfileActions);
$("#profileForm").onsubmit = (e) => {
  e.preventDefault();
  const p = readProfile();
  if (!p.name || !p.classInfo || !p.email) return;
  reset(p);
  $("#profileDialog").close();
  $("main").inert = false;
  log("lab_started");
  if (teacher()) {
    teacherDashboard();
    $("#teacherDialog").showModal();
  }
};
const materials = [
  [
    "燕麥胚芽鞘 × 3",
    '<path d="M60 87V25" stroke="#65a772" stroke-width="9" stroke-linecap="round"/><rect x="36" y="84" width="48" height="10" rx="3" fill="#af7851"/><path d="M40 94L47 110H74L81 94" fill="#d6a878"/>',
  ],
  [
    "單側光源 × 3",
    '<path d="M70 22L32 8V78L70 58Z" fill="#f9d779" opacity=".35"/><rect x="70" y="20" width="15" height="40" rx="5" fill="#f3b946"/><path d="M78 61V104M60 105H97" stroke="#658087" stroke-width="4"/>',
  ],
  [
    "不透光帽 × 1",
    '<path d="M43 90V40Q60 14 77 40V90Z" fill="#344a50" stroke="#15333b" stroke-width="3"/>',
  ],
  [
    "下部遮光套 × 1",
    '<path d="M43 18V103Q60 114 77 103V18" fill="#344a50" stroke="#15333b" stroke-width="3"/><ellipse cx="60" cy="18" rx="17" ry="7" fill="#edf5ee" stroke="#15333b" stroke-width="3"/>',
  ],
  [
    "直尺 × 1",
    '<rect x="40" y="10" width="40" height="100" rx="3" fill="#f9d779" stroke="#658087" stroke-width="3"/><path d="M40 25H58M40 35H50M40 45H58M40 55H50M40 65H58M40 75H50M40 85H58M40 95H50" stroke="#658087" stroke-width="2"/>',
  ],
  [
    "計時工具 × 1",
    '<circle cx="60" cy="64" r="34" fill="#edf8f2" stroke="#658087" stroke-width="3"/><path d="M60 64V40M60 64L80 72M49 20H71" stroke="#087b78" stroke-width="4"/>',
  ],
];
$("#equipmentBank").innerHTML = materials
  .map(
    ([label, shapes]) =>
      `<div class="equipment"><svg viewBox="0 0 120 120" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">${shapes}</svg><span>${label}</span></div>`,
  )
  .join("");
$("#contextPlant").innerHTML = contextComparison();
$("#reflectionContext").innerHTML = reflectionContext();
$("#learningPoints").innerHTML = learningPointsHTML();
$("#mechanismDiagram").innerHTML = mechanismSVG();
$("#mechanismFlow").innerHTML = phototropismFlowHTML();
document.addEventListener("visibilitychange", () => {
  accountTime();
  timingVisible = !document.hidden;
  lastActive = Date.now();
  if (document.hidden) save();
});
window.addEventListener("pagehide", () => {
  save();
  cloudSync.leave();
});
window.addEventListener("beforeunload", (e) => {
  save();
  if (state?.profile && !allowUnload) {
    e.preventDefault();
    e.returnValue = "";
  }
});
setInterval(save, 15000);
cloudSync = createCloudSync({
  endpoint: window.VL3_CLOUD_CONFIG?.endpoint || "",
  storage: localStorage,
  records,
  validate: valid,
  status(kind, text) {
    for (const id of ["syncStatus", "loginCloudStatus"]) {
      $("#" + id).textContent = text;
      $("#" + id).dataset.state = kind;
    }
  },
});
showLogin();
function sameSet(a, b) {
  return a.length === b.length && b.every((x) => a.includes(x));
}
function variableCorrect(record, key) {
  const selected = record.variables[key];
  return selected.length ? sameSet(selected, EXPECTED[key]) : null;
}
function variableExcelCell(record, key) {
  const correct = variableCorrect(record, key);
  const value = record.variables[key]
    .map(id => variableDefinitions(record)[id]).join("；");
  const mark = correct === null ? "" : correct ? "✓ " : "✕ ";
  return excelCell(mark + value, "classifying", correct);
}
function colourRule(cell, ref, max) {
  return {
    cell,
    formulas: [
      `AND(ISNUMBER(${ref}),${ref}=${max})`,
      `AND(ISNUMBER(${ref}),${ref}=0)`,
      `AND(ISNUMBER(${ref}),${ref}>0,${ref}<${max})`,
    ],
  };
}
const SCORING_COLUMNS = [
    ["id", "紀錄識別碼", "identity"],
    ["name", "姓名", "identity"],
    ["class", "班別", "identity"],
    ["status", "完成狀態", "identity"],
    ["initial", "觀察｜初步觀察・教師（0–2）", "observing", 2],
    ["observations", "觀察｜主探究及頂端比較・自動（0–2）", "observing"],
    ["observing", "SPS 觀察（0–4）", "observing"],
    ["iv", "分類｜自變量（0–1）", "classifying"],
    ["dv", "分類｜因變量（0–1）", "classifying"],
    ["cv", "分類｜控制變量（0–2）", "classifying"],
    ["classifying", "SPS 分類（0–4）", "classifying"],
    ["hypothesis", "設計｜原始預測與理由・教師（0–2）", "designing", 2],
    ["assumptions", "設計｜公平比較前提（0–1）", "designing"],
    ["control", "設計｜對照組・教師（0–1）", "designing", 1],
    ["designing", "SPS 設計（0–4）", "designing"],
    ["run", "實作｜延伸角度量度準確性（0–2）", "conducting"],
    ["setup", "實作｜裝置設計・教師（0–2）", "conducting", 2],
    ["conducting", "SPS 實作（0–4）", "conducting"],
    ["conclusions", "推論｜主探究及延伸比較（舊0–2／新版0–4）", "inferring"],
    ["evidence", "推論｜數據解釋・教師（舊0–2／新版不適用）", "inferring", 2],
    ["inferring", "SPS 推論（0–4）", "inferring"],
    ["reflection", "溝通｜反思表達・教師（舊0–2／新版不適用）", "communicating", 2],
    ["submission", "溝通｜數據紀錄及證據表達・教師（舊0–2／新版0–4）", "communicating", 2],
    ["communicating", "SPS 溝通（0–4）", "communicating"],
    ["sps", "SPS 總分（0–24）", "score"],
    ["tip", "知識｜向光性名稱及感光部位・教師（0–2）", "knowledge", 2],
    ["growth", "知識｜不均勻延長及彎曲方向・教師（0–2）", "knowledge", 2],
    ["auxin", "知識｜生長素與生長訊號・教師（0–2）", "knowledge", 2],
    ["revision", "知識｜情境應用／舊版證據修訂・教師（0–2）", "knowledge", 2],
    ["knowledge", "知識／綜合解釋總分（舊0–8／新版0–5）", "score"],
    ["overall", "整體（舊0–32／新版0–29）", "score"],
    ["marking", "評分狀態", "score"],
    ["integrated", "綜合解釋・教師（新版0–5／舊版不適用）", "knowledge", 5],
    ["rubricVersion", "題目／評分版本", "reference"],
    ["activityMax", "活動滿分", "reference"],
];
function manualScoringMaximums(r) {
  const current = r.experimentVersion >= 19;
  return Object.fromEntries(SCORING_COLUMNS.filter(([id, , , max]) => max && (
    current ? ["initial", "hypothesis", "control", "setup", "submission", "integrated"].includes(id)
      : id !== "integrated" && (newExperiment(r) || id !== "tip")
  )).map(([id, , , max]) => [id, current && id === "submission" ? 4 : max]));
}
function scoringWorkbook(all) {
  const cols = SCORING_COLUMNS;
  const col = Object.fromEntries(cols.map((c, i) => [c[0], colName(i)]));
  const rows = [cols.map((c) => excelCell(c[1], c[2]))],
    validations = [],
    conditional = [];
  all.forEach((r, i) => {
    const n = i + 2,
      ref = (id) => col[id] + n;
    const current = r.experimentVersion >= 19;
    const manualMaxima = manualScoringMaximums(r);
    const applicable = c => Object.hasOwn(manualMaxima, c[0]);
    const maximum = c => manualMaxima[c[0]] ?? c[3];
    const valid = (id,max,integer=true) => `IFERROR(AND(ISNUMBER(${ref(id)}),${ref(id)}>=0,${ref(id)}<=${max}${integer?`,MOD(${ref(id)},1)=0`:''}),FALSE)`;
    const sum = (ids, required = ids) => {
      const needed=[...new Set([...required,...ids.filter(id=>applicable(cols.find(c=>c[0]===id)))])];
      const guards=needed.map(id=>{const c=cols.find(c=>c[0]===id);return c[3]?valid(id,maximum(c)):valid(id,["sps"].includes(id)?24:id==="knowledge"?(current?5:8):4,false);});
      return `IF(AND(${guards.join(',')}),ROUND(SUM(${ids.map(ref).join(",")}),2),"待評")`;
    };
    const raw = {
      id: r.id,
      name: r.profile.name,
      class: r.profile.classInfo,
      status: statusOf(r),
      observations: mainObservationScore(r),
      iv: variableCorrect(r, "iv") ? 1 : 0,
      dv: variableCorrect(r, "dv") ? 1 : 0,
      cv: variableCorrect(r, "cv") ? 2 : 0,
      assumptions: sameSet(
        r.assumptions,
        assumptionsFor(r)
          .filter((a) => a[2])
          .map((a) => a[0]),
      )
        ? 1
        : 0,
      run: newExperiment(r)
        ? angleScore(r)
        : r.events.some((e) => e.type === "experiment_completed") &&
            Object.keys(GROUPS).every((id) => OUTCOMES[r.observations[id]])
          ? 2
          : 0,
      conclusions: current ? Math.round(inferenceScore(r)*200)/100 : inferenceScore(r),
      rubricVersion: current ? VL3_RUBRIC19.version : "legacy-v"+r.experimentVersion,
      activityMax: current ? VL3_RUBRIC19.activityMax : 32,
      submission: graphScore(r),
      tip: !newExperiment(r) ? (r.form.qTip === ANSWERS.qTip ? 2 : 0) : "",
    };
    const formula = {
      observing: sum(["initial", "observations"], ["initial"]),
      classifying: `SUM(${ref("iv")},${ref("dv")},${ref("cv")})`,
      designing: sum(
        ["hypothesis", "assumptions", "control"],
        ["hypothesis", "control"],
      ),
      conducting: sum(["run", "setup"], ["setup"]),
      inferring: current ? ref("conclusions") : sum(["conclusions", "evidence"], ["evidence"]),
      communicating: current ? sum(["submission"]) : sum(["reflection", "submission"], ["reflection"]),
      sps: sum([
        "observing",
        "classifying",
        "designing",
        "conducting",
        "inferring",
        "communicating",
      ]),
      knowledge: current ? sum(["integrated"]) : sum(
        ["tip", "growth", "auxin", "revision"],
        newExperiment(r)
          ? ["tip", "growth", "auxin", "revision"]
          : ["growth", "auxin", "revision"],
      ),
      overall: `IF(AND(COUNT(${ref("sps")},${ref("knowledge")})=2,${ref("status")}="已完成"),ROUND(SUM(${ref("sps")},${ref("knowledge")}),2),"待評／未完成")`,
      marking: `IF(AND(${cols.filter(applicable).map(c=>valid(c[0],maximum(c))).join(',')},${ref("status")}="已完成"),"評分完成","待教師評分／學生未完成")`,
    };
    if (r.grade?.state === "graded" && Number.isFinite(r.grade.score)) {
      const originalMarks = Object.keys(manualMaxima).map(id => {
        const value = r.grade.manual[id];
        return value === undefined ? `${ref(id)}=""` : `AND(ISNUMBER(${ref(id)}),${ref(id)}=${value})`;
      });
      const unchanged = `AND(${originalMarks.join(",")})`;
      formula.overall = `IF(${unchanged},${r.grade.score},${formula.overall})`;
      formula.marking = `IF(${unchanged},"評分完成",${formula.marking})`;
    }
    rows.push(
      cols.map((c) => {
        if (applicable(c)) {
          validations.push({ range: ref(c[0]), max: maximum(c) });
          conditional.push(colourRule(ref(c[0]), ref(c[0]), maximum(c)));
        }
        if (c[3] && !applicable(c) && !(c[0] === "tip" && !newExperiment(r))) return excelCell("不適用",c[2]);
        return formula[c[0]]
          ? excelFormula(formula[c[0]], c[2], c[0] === "overall" && r.grade?.state === "graded" ? r.grade.score : undefined)
          : excelCell(r.grade?.manual?.[c[0]] ?? raw[c[0]] ?? "", c[2]);
      }),
    );
    [
      "observing",
      "classifying",
      "designing",
      "conducting",
      "inferring",
      "communicating",
    ].forEach((id) => conditional.push(colourRule(ref(id), ref(id), 4)));
    conditional.push(
      colourRule(ref("sps"), ref("sps"), 24),
      colourRule(ref("knowledge"), ref("knowledge"), current ? 5 : 8),
      colourRule(ref("overall"), ref("overall"), current ? 29 : 32),
    );
  });
  const rubric = [
    ["評分項目", "滿分", "準則／注意事項"],
    [
      "跨 VL 校準狀態",
      "",
      "此 rubric 為待跨VL校準初稿，尚未驗證；不以用時、完成率或點擊次數直接換算能力。",
    ],
    [
      "初步觀察",
      2,
      "2：準確描述胚芽鞘與單側光源及彎曲；1：部分描述；0：沒有相關描述。",
    ],
    [
      "定性觀察",
      2,
      "主探究A、B、C三組彎曲方向共1分，延伸一A、D兩項延長表現共1分。舊版按原題目及模型評分；原始觀察保留。",
    ],
    ["變量分類", 4, "獨立及因變量各 1；控制變量完整選對得 2，錯選或漏選得 0。"],
    [
      "原始假說與理由",
      2,
      "三段均有可測試預測與合理理由得2，部分完整得1，缺乏可測試內容得0。預測與模型不符不直接扣分；舊版按原探究評分。",
    ],
    [
      "實驗前提",
      1,
      "完整選擇初始狀況、無機械限制、無明顯溫差三項，且不選種類相同毋須控制大小得1；舊版按原選項。",
    ],
    [
      "對照組",
      1,
      "主探究以A不遮光比較B頂端遮光及C下部遮光，保持其餘條件相同得1。延伸一完整A與切頂D的比較另供證據評閱；舊版按原設計評分。",
    ],
    [
      "實驗操作",
      2,
      "延伸二 E、F 只接受0°，G、H 接受33–37°（35° ±2°）；每組0.5。量度方法與裝置品質仍由教師評閱。不以點擊或用時評分。",
    ],
    [
      "裝置設計",
      2,
      "A、B、C三組遮光處理、單側光源及固定條件清楚得2，部分完整1，不能形成有效比較0；舊版按原設計。",
    ],
    [
      "結論比較",
      2,
      "主探究3題、延伸一1題、延伸二3題共2分，按答對比例計分。延伸二第3題三個填空各佔該題三分之一，整題權重與其他比較題相同；舊版按原題目評分。",
    ],
    [
      "數據解釋",
      2,
      "依學習反思評閱：合理連結右側光源、頂端感光、生長素在左側（背光側）較多並向下傳遞、左側細胞延長較多及向右彎曲得2；部分連結得1；無相關解釋得0。由教師評閱，不以關鍵字自動判分；舊版按原題目。",
    ],
    [
      "反思表達",
      2,
      "以清楚、連貫的因果關係解釋情境圖中胚芽鞘向右彎曲得2；部分清楚得1；無相關反思得0。舊版按原始想法、比較證據及修訂評閱。",
    ],
    [
      "數據紀錄及證據表達",
      2,
      "教師按角度、方向及比較證據是否表達清楚評閱：清楚完整2，部分清楚1，未顯示相關表達0；舊版保留原圖表評分。",
    ],
    [
      "名稱及感光部位",
      2,
      "教師：正確運用向光性／正向光性名稱及頂端感光各1；綜合探究答案與反思。",
    ],
    [
      "感光與生長部位",
      2,
      "2：正確連結兩側不均勻延長及彎曲方向，包括主探究左光向左及瓊脂左置向右；1：部分正確；0：未顯示理解。",
    ],
    [
      "生長素機制",
      2,
      "2：說明生長素是植物激素、頂端產生可向下傳遞的生長促進作用；1：部分正確；0：未顯示理解。",
    ],
    [
      "情境應用／舊版證據修訂",
      2,
      "把學習重點正確應用於右側光源情境，指出左側是背光側、延長較多，故向右彎曲得2；部分正確得1；無相關應用得0。舊版按原題目評閱。",
    ],
    [
      "總分",
      32,
      "六項 SPS 各4，共24；新知識共8。新版11項教師分數填妥及反思完成後才顯示整體分數；舊版10項。",
    ],
    ["空白與零分", "", "空白為待評，0 為明確零分。公式由 Excel 開啟時重算。"],
    [
      "人工分數保存",
      "",
      "分數只存在教師保存的 Excel 檔案；再次下載不會讀入舊檔人工分數。",
    ],
  ];
  rubric.push(["版本19：綜合解釋",5,VL3_RUBRIC19.points.map((p,i)=>(i+1)+". "+p[0]).join("；")+" "+VL3_RUBRIC19.marking[0]],
    ["版本19：SPS與適用欄",24,"觀察、分類、設計、實作各4分；推論按現有7項比較比例計4分；溝通只按讀數與方向表達評0–4（完整清楚4，大致清楚3，部分2，少量1，無相關表達0）。不再以反思內容在SPS或舊知識欄重複計分。"],
    ["版本19：總分及非法值",29,"六項SPS24＋綜合解釋5＝29；舊版保留32與原規準。僅適用人工欄須填；空白待評、0已評、不適用不阻擋。公式檢查整數上下限及文字，貼上非法分數不能得有效總分。舊Excel須重新匯出。"]);
  return {
    sheet: { name: "教師評分", rows, validations, conditional },
    rubric: {
      name: "評分準則",
      rows: rubric.map((row) => row.map((v) => excelCell(v, "reference"))),
    },
    col,
  };
}
async function exportExcel() {
  if (!teacher() || !(await teacherDashboard())) return;
  const all = sharedRecords;
  if (!all.length) return message("暫無學生紀錄可匯出。");
  const scoring = scoringWorkbook(all);
  const headers = [
    ["紀錄識別碼", "identity"],
    ["姓名", "identity"],
    ["班別", "identity"],
    ["狀態", "identity"],
    ["初步觀察", "observing"],
    ["原始假說", "designing"],
    ["原始理由", "designing"],
    ["自變量", "classifying"],
    ["因變量", "classifying"],
    ["控制變量", "classifying"],
    ["實驗前提", "designing"],
    ["對照組設計", "designing"],
    ["裝置文字設計", "conducting"],
    ["感光部位", "knowledge"],
    ["組別比較", "inferring"],
    ["下部遮光反應", "inferring"],
    ["證據限制", "knowledge"],
    ["數據解釋", "inferring"],
    ["學習反思", "communicating"],
    ["總時間（秒）", "identity"],
  ];
  const extraFields = [
    // Keep this historical export column so older answers and workbook layout survive.
    ["initialIdea", "初步想法（舊版）", "observing"],
    ["comparison", "指定比較（舊版）", "classifying"],
    ["qShade", "頂端遮光比較", "inferring"],
    ["qSites", "感光與彎曲位置", "inferring"],
    ["extPrediction", "延伸原始預測", "designing"],
    ["extReason", "延伸原始理由", "designing"],
    ["extFair", "延伸公平比較", "designing"],
    ["extEF", "E–F 比較", "inferring"],
    ["extPosition", "F–G–H 比較", "inferring"],
    ["extSides", "兩側延長與方向", "knowledge"],
    ["extDark", "黑暗彎曲推論", "inferring"],
    ["extLimit", "延伸證據限制", "knowledge"],
    ["extEvidence", "延伸數據解釋", "inferring"],
    ["extControl", "額外對照（選答）", "designing"],
    ["knowledgeName", "向光性名稱檢核", "knowledge"],
    ["tipPrediction", "延伸一原始預測", "designing"],
    ["tipReason", "延伸一原始理由", "designing"],
    ["tipFair", "延伸一公平比較", "designing"],
    ["tipLimit", "延伸一證據限制", "inferring"],
    ["substancePrediction", "物質 X 待測想法", "inferring"],
    ["tipEvidence", "延伸一數據解釋", "inferring"],
    ["extLightInference", "單側光與物質 X 的推論", "inferring"],
    ["extXAmount", "左側物質 X 的量", "inferring"],
    ["extCellElongation", "左側細胞延長", "inferring"],
    ["extBendDirection", "胚芽鞘彎曲方向", "inferring"],
  ];
  extraFields.forEach(([, label, category]) => headers.push([label, category]));
  const extensionRows = [
    [
      "紀錄識別碼",
      "姓名",
      "裝置",
      "瓊脂處理／位置",
      "首次延長",
      "首次角度（°）",
      "首次方向",
      "最後延長",
      "最後角度（°）",
      "最後方向",
      "模型角度（°）",
      "模型方向",
      "棒高（°）",
      "棒方向",
      "與自身讀數一致",
    ],
  ];
  const answers = [headers.map(([v, g]) => excelCell(v, g))],
    observations = [
      [
        ...[
          "紀錄識別碼",
          "姓名",
          "組別",
          "處理",
          "第一次觀察",
          "目前觀察",
          "模型典型反應",
          "探究階段",
        ].map((v) => excelCell(v, "observing")),
      ],
    ],
    events = [
      ["紀錄識別碼", "時間", "階段", "事件", "詳細內容"].map((v) =>
        excelCell(v, "identity"),
      ),
    ],
    designs = [
      ["紀錄識別碼", "姓名", "班別", "設計方式", "裝置圖"].map((v) =>
        excelCell(v, "conducting"),
      ),
    ],
    snapshots = [
      ["紀錄識別碼", "片段", "完整紀錄 JSON"].map((v) =>
        excelCell(v, "reference"),
      ),
    ],
    images = [],
    conditional = [];
  all.forEach((r, i) => {
    const f = r.form,
      original = r.initialDesign?.form,
      values = [
        r.id,
        r.profile.name,
        r.profile.classInfo,
        statusOf(r),
        f.observation,
        original
          ? r.initialDesign.hypothesisText ||
            hypothesis(original, r.experimentVersion)
          : "尚未開始",
        original?.reason || "",
        ...["iv", "dv", "cv"].map((g) =>
          r.variables[g].map((n) => variableDefinitions(r)[n]).join("；"),
        ),
        r.assumptions
          .map((id) => assumptionsFor(r).find((a) => a[0] === id)?.[1])
          .join("；"),
        f.controlPlan,
        r.setup.description,
        f.qTip === "tip" ? "頂端" : f.qTip === "below" ? "頂端以下位置" : "",
        newExperiment(r) ? answerOption("qCap", f.qCap, r) : comparisonText(r),
        OUTCOMES[f.qBelow] || "",
        limitationText(r),
        f.evidence || "",
        f.reflection,
        totalSeconds(r),
        ...extraFields.map(([id]) => {
          if (id === "extSides" || Object.hasOwn(EXT_CLOZE_ANSWERS, id)) return f[id] ? answerOption(id, f[id], r) : "";
          if (id === "knowledgeName") return f[id] ? ({ positive: "正向光性", negative: "負向光性" }[f[id]] || "") : "";
          if (id === "tipEvidence") return f.tipEvidence || "";
          if (id === "extLightInference") return f.extLightInference || "";
          if (id === "substancePrediction") return f[id] ? answerOption(id, f[id], r) : "";
          if (["tipFair", "tipLimit"].includes(id))
            return f[id] ? answerOption(id, f[id], r) : "";
          if (["extFair", "extDark", "extLimit", "extEvidence", "extControl"].includes(id))
            return f[id] ? answerOption(id, f[id], r) : "";
          if (id === "qSites")
            return f.qSites ? answerOption(id, f.qSites, r) : "";
          if (id === "initialIdea") return f.initialIdea || "";
          if (id === "comparison")
            return f.comparison ? answerOption(id, f.comparison, r) : "";
          if (TIP_FIELDS.includes(id)) {
            if (!threeStage(r)) return "";
            if (id === "tipPrediction")
              return (
                TIP_PREDICTIONS[r.tipInquiry.initialPrediction?.prediction] ||
                ""
              );
            if (id === "tipReason")
              return r.tipInquiry.initialPrediction?.reason || "";
            return answerOption(id, f[id], r);
          }
          if (id === "extPrediction")
            return DIRECTIONS[r.extension?.initialPrediction?.prediction] || "";
          if (id === "extReason")
            return r.extension?.initialPrediction?.reason || "";
          return NEW_FIELDS.includes(id) && newExperiment(r)
            ? answerOption(id, f[id], r)
            : "";
        }),
      ];
    const marks = {
      10: sameSet(
        r.assumptions,
        assumptionsFor(r)
          .filter((a) => a[2])
          .map((a) => a[0]),
      ),
      13: f.qTip ? f.qTip === ANSWERS.qTip : null,
      14: f.qCap ? f.qCap === comparisonAnswer(r) : null,
      15: f.qBelow ? f.qBelow === ANSWERS.qBelow : null,
      16: f.qLimit ? f.qLimit === ANSWERS.qLimit : null,
    };
    extraFields.forEach(([id], j) => {
      const target = {
        ...mainAnswersFor(r),
        ...(threeStage(r) ? tipAnswersFor(r) : {}),
        ...extensionAnswersFor(r),
        knowledgeName: "positive",
      }[id];
      if (target && f[id]) marks[20 + j] = f[id] === target;
    });
    answers.push(
      values.map((v, c) => c >= 7 && c <= 9
        ? variableExcelCell(r, ["iv", "dv", "cv"][c - 7])
        : excelCell(v, headers[c][1], marks[c] ?? null)),
    );
    const n = i + 2;
    [
      [4, "initial", 2],
      [5, "hypothesis", 2],
      [6, "hypothesis", 2],
      [11, "control", 1],
      [12, "setup", 2],
      [17, "evidence", 2],
      [18, "reflection", 2],
      ...(threeStage(r)
        ? [
            [35, "hypothesis", 2],
            [36, "hypothesis", 2],
          ]
        : []),
    ].forEach(([c, id, max]) =>
      conditional.push(
        colourRule(
          colName(c) + n,
          `INDIRECT("'教師評分'!${scoring.col[r.experimentVersion >= 19 && id === "reflection" ? "integrated" : id]}${n}")`,
          r.experimentVersion >= 19 && id === "reflection" ? 5 : max,
        ),
      ),
    );
    Object.entries(groupDefinitions(r)).forEach(([id, g]) => {
      const outcome = g.bend ? "bend" : "straight";
      const expected = newExperiment(r) ? mainModel(id, r) : outcome;
      const correct = r.observations[id]
        ? newExperiment(r)
          ? mainObservationFields(r).every(
              (k) => r.observations[id][k] === expected[k],
            )
          : r.observations[id] === outcome
        : null;
      observations.push([
        r.id,
        r.profile.name,
        sampleName(id, r),
        g.label,
        mainObservationText(r.firstObservations?.[id]),
        excelCell(
          mainObservationText(r.observations[id]),
          "observing",
          correct,
        ),
        mainObservationText(expected),
        "主探究",
      ]);
    });
    if (threeStage(r))
      TIP_IDS.forEach((id) => {
        const current = r.tipInquiry.observations[id];
        const expected = tipModel(id, r);
        observations.push([
          r.id,
          r.profile.name,
          sampleName(id, r),
          GROUPS[id].label,
          tipObservationText(r.tipInquiry.firstObservations?.observations[id], r),
          excelCell(
            tipObservationText(current, r),
            "observing",
            current
              ? tipObservationFields(r).every(
                  (key) => current[key] === expected[key],
                )
              : null,
          ),
          tipObservationText(expected, r),
          "延伸一",
        ]);
      });
    if (newExperiment(r))
      EXT_IDS.forEach((id) => {
        const e = r.extension,
          first = e.firstReadings?.readings[id],
          final = e.readings[id],
          point = e.graph[id],
          model = extensionModel(id, r);
        const consistent =
          !!final &&
          !!point &&
          final.angle === point.angle &&
          final.direction === point.direction;
        extensionRows.push([
          r.id,
          r.profile.name,
          id,
          EXT_LABELS[id],
          GROWTH[first?.growth] || "",
          first?.angle ?? "",
          DIRECTIONS[first?.direction] || "",
          excelCell(
            GROWTH[final?.growth] || "",
            "observing",
            final?.growth ? final.growth === model.growth : null,
          ),
          excelCell(
            final?.angle ?? "",
            "conducting",
            final ? extensionAngleCorrect(id, final.angle) : null,
          ),
          excelCell(
            DIRECTIONS[final?.direction] || "",
            "observing",
            final ? final.direction === model.direction : null,
          ),
          model.angle,
          DIRECTIONS[model.direction],
          excelCell(
            point?.angle ?? "",
            "communicating",
            point && final ? point.angle === final.angle : null,
          ),
          excelCell(
            DIRECTIONS[point?.direction] || "",
            "communicating",
            point && final ? point.direction === final.direction : null,
          ),
          consistent ? "是" : "尚未一致",
        ]);
      });
    r.events.forEach((e) =>
      events.push([r.id, e.at, e.phase, e.type, JSON.stringify(e.detail)]),
    );
    const designRow = designs.length;
    designs.push([
      r.id,
      r.profile.name,
      r.profile.classInfo,
      r.setup.method,
      "",
    ]);
    if (
      safeImage(r.setup.image) &&
      !r.setup.image.startsWith("data:image/webp")
    )
      images.push({
        row: designRow,
        ext: r.setup.image.startsWith("data:image/jpeg") ? "jpeg" : "png",
        data: r.setup.image,
      });
    const json = JSON.stringify(r);
    for (let j = 0; j < json.length; j += 30000)
      snapshots.push([
        r.id,
        Math.floor(j / 30000) + 1,
        json.slice(j, j + 30000),
      ]);
  });
  for (const r of all.filter(newExperiment)) {
    if (!Object.keys(r.extension.graph).length) continue;
    const row = designs.length;
    designs.push([r.id, r.profile.name, r.profile.classInfo, "學生棒形圖", ""]);
    const png = await svgPNG(barChartSVG(r.extension.graph));
    images.push({ row, ext: "png", data: png });
  }
  download(
    workbook(
      [
        { name: "學生探究答案", rows: answers, conditional },
        { name: "定性觀察紀錄", rows: observations },
        { name: "延伸量度與棒形圖", rows: extensionRows },
        scoring.sheet,
        scoring.rubric,
        { name: "操作事件紀錄", rows: events },
        { name: "原始與遞交快照", rows: snapshots },
        { name: "裝置設計圖", rows: designs },
      ],
      images,
    ),
    "VL3_胚芽鞘向光生長_全班學習紀錄.xlsx",
  );
}
$("#exportExcel").onclick = exportExcel;

function queueSync(record) {
  cloudSync?.enqueue(record);
}
async function flushSync() {
  try {
    await cloudSync.flush();
    return true;
  } catch {
    return false;
  }
}
function retryCloud() {
  cloudSync.recover();
  cloudSync.flush().catch(() => {});
}
$("#retryCloud").onclick = $("#loginRetryCloud").onclick = retryCloud;
window.addEventListener("online", retryCloud);
// Keep the previous Python outbox intact; migrate its records to this collector.
const legacyOutbox = readJSON("phototropismLab.outbox.v1", {});
if (!storageErrors.has("phototropismLab.outbox.v1"))
  Object.values(legacyOutbox || {}).forEach((entry) => {
    if (valid(entry?.record)) cloudSync.enqueue(entry.record);
  });
const previousCurrent = readJSON(CURRENT_KEY, null);
if (valid(previousCurrent)) cloudSync.enqueue(previousCurrent);
cloudSync.recover();
setInterval(() => cloudSync.flush().catch(() => {}), 15000);

if (storageErrors.size)
  message(
    "部分本機備份損壞，原資料保留；請下載現有紀錄備份，不要清除瀏覽器資料。",
  );
