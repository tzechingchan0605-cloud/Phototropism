"use strict";

// Read only the workbook metadata and the teacher scoring worksheet.
async function readGradeWorkbook(file) {
  const limit = 24 * 1024 * 1024;
  if (file.size > 100 * 1024 * 1024) throw Error("Excel 檔案過大。");
  const zip = new DataView(await file.arrayBuffer());
  const text = new TextDecoder("utf-8", { fatal: true });
  let end = zip.byteLength - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && (zip.getUint32(end, true) !== 0x06054b50 ||
    end + 22 + zip.getUint16(end + 20, true) !== zip.byteLength)) end--;
  if (end < minimum) throw Error("無法讀取 Excel 檔案。");

  const entries = new Map();
  const count = zip.getUint16(end + 10, true);
  let cursor = zip.getUint32(end + 16, true);
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || zip.getUint32(cursor, true) !== 0x02014b50)
      throw Error("Excel 檔案目錄不完整。");
    const nameLength = zip.getUint16(cursor + 28, true);
    const name = text.decode(new Uint8Array(zip.buffer, cursor + 46, nameLength));
    entries.set(name, {
      method: zip.getUint16(cursor + 10, true),
      compressed: zip.getUint32(cursor + 20, true),
      size: zip.getUint32(cursor + 24, true),
      offset: zip.getUint32(cursor + 42, true),
    });
    cursor += 46 + nameLength + zip.getUint16(cursor + 30, true) + zip.getUint16(cursor + 32, true);
  }

  async function xmlPart(name) {
    const part = entries.get(name);
    if (!part || part.size > limit || part.offset + 30 > end ||
        zip.getUint32(part.offset, true) !== 0x04034b50 || ![0, 8].includes(part.method))
      throw Error("Excel 工作表無法讀取。");
    const start = part.offset + 30 + zip.getUint16(part.offset + 26, true) + zip.getUint16(part.offset + 28, true);
    if (start + part.compressed > end) throw Error("Excel 工作表資料不完整。");
    let bytes = new Uint8Array(zip.buffer, start, part.compressed);
    if (part.method === 8) {
      const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      bytes = new Uint8Array(part.size);
      let written = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (written + value.length > bytes.length) {
          await reader.cancel();
          throw Error("Excel 工作表大小有誤。");
        }
        bytes.set(value, written);
        written += value.length;
      }
      if (written !== part.size) throw Error("Excel 工作表資料不完整。");
    } else if (bytes.length !== part.size) {
      throw Error("Excel 工作表大小有誤。");
    }
    const doc = new DOMParser().parseFromString(text.decode(bytes), "application/xml");
    if (tags(doc, "parsererror").length) throw Error("Excel 工作表格式有誤。");
    return doc;
  }

  function tags(node, tag) {
    return Array.from(node.getElementsByTagNameNS("*", tag));
  }
  function partName(relationship) {
    if (!relationship || relationship.getAttribute("TargetMode") === "External")
      throw Error("找不到 Excel 內的工作表。");
    const path = new URL(relationship.getAttribute("Target"), "https://vl3.invalid/xl/workbook.xml");
    if (path.origin !== "https://vl3.invalid") throw Error("找不到 Excel 內的工作表。");
    return path.pathname.slice(1);
  }
  const [book, relationships] = await Promise.all([
    xmlPart("xl/workbook.xml"),
    xmlPart("xl/_rels/workbook.xml.rels"),
  ]);
  const scoring = tags(book, "sheet").find(sheet => sheet.getAttribute("name") === "教師評分");
  if (!scoring) throw Error("找不到「教師評分」工作表。");
  const scoringId = Array.from(scoring.attributes).find(attr => attr.localName === "id")?.value;
  const links = tags(relationships, "Relationship");
  const stringsPart = links.find(link => link.getAttribute("Type")?.endsWith("/sharedStrings"));
  const [worksheet, sharedStrings] = await Promise.all([
    xmlPart(partName(links.find(link => link.getAttribute("Id") === scoringId))),
    stringsPart ? xmlPart(partName(stringsPart)) : null,
  ]);
  const cellText = node => tags(node, "t").map(run => run.textContent).join("");
  const strings = sharedStrings ? tags(sharedStrings, "si").map(cellText) : [];
  function readCell(cell) {
    const type = cell.getAttribute("t");
    const value = tags(cell, "v")[0]?.textContent;
    if (type === "inlineStr") return cellText(cell);
    if (value == null || value === "") return "";
    if (type === "s") return strings[Number(value)];
    if (type === "e" || type === "b") return NaN;
    return !type || type === "n" ? Number(value) : value;
  }
  return tags(worksheet, "row").map(row => ({
    number: row.getAttribute("r"),
    cells: new Map(tags(row, "c").map(cell => [cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0], readCell(cell)])),
  }));
}

function workbookGrades(rows, records, confirmUngraded) {
  const columnKey = value => typeof value === "string"
    ? value.split(/[（(]/)[0].trim().replace("分類｜獨立變量", "分類｜自變量") : "";
  const header = rows.find(({ cells }) => [...cells.values()].includes("紀錄識別碼"));
  const labels = new Map(Array.from(header?.cells ?? [], ([column, value]) => [columnKey(value), column]));
  const positions = new Map(SCORING_COLUMNS.map(([id, label]) => [id, labels.get(columnKey(label))]));
  if (!positions.get("id") || !positions.get("overall")) throw Error("Excel 欠缺紀錄識別碼或整體分數欄。");
  const recordsById = new Map(records.map(record => [record.id, record]));
  const entries = [], seen = new Set();
  let skipped = 0;
  for (const { number, cells } of rows.slice(rows.indexOf(header) + 1)) {
    const get = key => cells.get(positions.get(key));
    const id = get("id");
    if (id == null || id === "") continue;
    const fail = () => { throw Error("請核對 Excel 評分或紀錄識別碼，第 " + number + " 行。"); };
    if (typeof id !== "string" || id.length > 200 || seen.has(id)) fail();
    seen.add(id);
    const record = recordsById.get(id);
    if (!record?.submittedAt) { skipped++; continue; }
    const maxima = manualScoringMaximums(record);
    const manual = {};
    const prefilledSubmission = graphScore(record);
    for (const [key, max] of Object.entries(maxima)) {
      const value = get(key);
      if (value == null || value === "" || value === "不適用") continue;
      if (key === "submission" && value === prefilledSubmission && !Number.isInteger(value)) continue;
      if (!Number.isInteger(value) || value < 0 || value > max) fail();
      manual[key] = value;
    }
    const overall = get("overall");
    const maximum = record.experimentVersion >= 19 ? 29 : 32;
    if (Number.isFinite(overall)) {
      if (overall < 0 || overall > maximum) fail();
      entries.push({ id, state: "graded", score: overall, manual });
      continue;
    }
    if (overall != null && overall !== "" && !["待評", "待評／未完成", "未評分"].includes(overall)) fail();

    const manualCount = Object.keys(manual).length;
    if (manualCount === Object.keys(maxima).length) {
      // Some workbooks suppress the total formula until the reflection is submitted.
      const automated = ["observations", "iv", "dv", "cv", "assumptions", "run", "conclusions"];
      if (!newExperiment(record)) automated.push("tip");
      const components = [...automated.map(get), ...Object.values(manual)];
      if (components.every(Number.isFinite)) {
        const score = Math.round(components.reduce((sum, value) => sum + value, 0) * 100) / 100;
        if (score < 0 || score > maximum) fail();
        entries.push({ id, state: "graded", score, manual });
        continue;
      }
    }
    // Older reports prefill the graph score in a column that also accepts manual marks.
    const hasManualMarks = Object.entries(manual).some(([key, value]) => key !== "submission" || value !== prefilledSubmission);
    if (hasManualMarks) entries.push({ id, state: "pending", score: null, manual });
    else if (confirmUngraded && Object.keys(maxima).every(key => positions.get(key)))
      entries.push({ id, state: "ungraded", score: null, manual: {} });
    else skipped++;
  }
  return { entries, skipped };
}

$("#gradeImportForm").onsubmit = async function (event) {
  event.preventDefault();
  if (!teacher() || this.hidden) return;
  const file = $("#gradeWorkbook").files[0], button = this.querySelector("button[type=submit]");
  if (!file || button.disabled) return;
  const status = $("#gradeImportStatus"), generation = dashboardGeneration;
  const confirmUngraded = $("#confirmUngradedRows").checked;
  button.disabled = true;
  status.textContent = "正在讀取 Excel 評分……";
  try {
    const parsed = await readGradeWorkbook(file);
    if (generation !== dashboardGeneration || !teacher()) return;
    const { entries, skipped } = workbookGrades(parsed, sharedRecords, confirmUngraded);
    if (!entries.length) throw Error("沒有可同步的已遞交紀錄。");
    const result = await cloudSync.importGrades(entries);
    if (generation !== dashboardGeneration || !teacher()) return;
    this.reset();
    status.textContent = `已同步 ${result.imported} 行；${result.pending} 行評分未齊；${skipped + result.skipped} 行未同步。`;
    await teacherDashboard();
  } catch (error) {
    if (generation === dashboardGeneration && teacher())
      status.textContent = "評分未確認同步：" + error.message;
  } finally {
    button.disabled = false;
  }
};
