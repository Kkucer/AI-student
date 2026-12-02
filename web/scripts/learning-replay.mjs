import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const loadSource = createRequire(import.meta.url);
loadSource.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { evaluate, demoFormula } = loadSource("../lib/demo.ts");
const { featuredLesson } = loadSource("../lib/lessons.ts");
const { getConcept, mapStatus, conceptLessonHref, links } = loadSource("../lib/knowledge.ts");
const { analyze, diagnosticFindings, patchFinding, prepareDiagnosticPractice, prepareSavedDiagnosticPractice, saveReport, withDiagnosticPracticeLock } = loadSource("../lib/diagnostics.ts");
const { buildExamPlan } = loadSource("../lib/exam-plan.ts");
const { listeningMarkdown } = loadSource("../lib/notebook.ts");
const { loadImageRecognitionModel } = loadSource("../lib/material-recognition.ts");
const { supportsModelImages } = loadSource("../lib/tutor-provider.ts");
const { diagnosticsKey, workbenchKey, reviewsKey } = loadSource("../lib/account-types.ts");
const { readPart, switchWorkspace, workspaceOwner, writePart } = loadSource("../lib/workspace-storage.ts");
const { mergeGuestWorkspace, mergeWorkspace } = loadSource("../lib/workspace-merge.ts");
const { createBoardSelection } = loadSource("../lib/board-selection.ts");
const { acknowledgeStudentReply, chatDraftKey, emptySession, newStep, submitTurn, changeStep, updateChatDraft, updateSession } = loadSource("../lib/study.ts");
const { addReviews, finishLessonReview, reviewCards, rateReview } = loadSource("../lib/review-store.ts");
const { reviewRepairs } = loadSource("../lib/review-repairs.ts");
const { forceLayout, neighborhood } = loadSource("../lib/graph-layout.ts");
const { formulaAt, analyzeNotesLocal, locateMarks, validateModelMarks, notesToSteps, stepMarkdown } = loadSource("../lib/derivation-notes.ts");
const { normalizeActions, localAgent, organizeNotesLocal } = loadSource("../lib/agent.ts");
const { buildDailyPlan, localDateKey } = loadSource("../lib/review-plan.ts");
const { personas, personaPrompt } = loadSource("../lib/tutor-personas.ts");
const { modelProviders } = loadSource("../lib/tutor-provider.ts");
const { buildDebate } = loadSource("../lib/arena-debate.ts");

const lesson = featuredLesson;
const correctDefinitions = "在同一时间微元里，位移微分是 v dt，速度微分是 a dt，所以两边都等于 av dt。";
const namesOnly = "速度是位置的可微函数。dv/dx 和 dv/dt 是不同的量；只说链式法则还不能推出这一步。";

function useWorkspaceFixture() {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, data) => storage.set(key, data),
    removeItem: key => storage.delete(key),
  };
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: "https://study.example" } });
}

test("识别前只读取模型元数据，正确区分图片模型、纯文字模型和失效连接", async () => {
  const signal = new AbortController().signal;
  const inspect = (payload, status = 200) => loadImageRecognitionModel(signal, async (url, options) => {
    assert.equal(url, "/api/material/recognize/vision");
    assert.equal(options.cache, "no-store");
    assert.equal(options.body, undefined);
    return Response.json(payload, { status });
  });
  const visual = await inspect({ modelEnabled: true, provider: "openai", model: "gpt-6-luna" });
  assert.deepEqual(visual, { provider: "openai", model: "gpt-6-luna" });
  assert.equal(supportsModelImages(visual.provider, visual.model), true);
  const textOnly = await inspect({ modelEnabled: true, provider: "deepseek", model: "deepseek-v4-pro" });
  assert.equal(supportsModelImages(textOnly.provider, textOnly.model), false);
  assert.equal(await inspect({ modelEnabled: false }), null);
  await assert.rejects(inspect({ modelEnabled: true, provider: "openai" }), /无法读取当前模型/);
  await assert.rejects(inspect({ modelEnabled: false }, 503), /无法检查图片识别模型/);
});

test("导入不同尺寸的游客白板时保留两边笔迹和历史选区，重复导入不会叠加", () => {
  const accountStroke = { id: crypto.randomUUID(), points: [{ x: 36, y: 624 }, { x: 148, y: 624 }] };
  const guestStroke = { id: crypto.randomUUID(), points: [{ x: 1080, y: 170 }, { x: 1160, y: 190 }] };
  const accountBoard = { width: 1000, height: 630, strokes: [accountStroke] };
  const guestBoard = { width: 1200, height: 420, strokes: [guestStroke] };
  const bounds = { x: 1060, y: 140, width: 120, height: 75 };
  const historical = createBoardSelection(guestBoard, bounds).selection;
  assert.ok(historical);
  const guestMessage = { id: crypto.randomUUID(), role: "user", text: "游客白板右侧的力线", step: newStep(), index: 0, sketch: historical };
  const workspace = (board, messages) => ({
    [workbenchKey]: JSON.stringify({ version: 1, sessions: { [lesson.id]: { ...emptySession, board, messages } } }),
  });
  const saved = workspace(accountBoard, []);
  const guest = workspace(guestBoard, [guestMessage]);
  const merged = mergeGuestWorkspace(saved, guest);
  const combined = JSON.parse(merged[workbenchKey]).sessions[lesson.id];
  assert.deepEqual(combined.board, { width: 1200, height: 630, strokes: [accountStroke, guestStroke] });
  assert.deepEqual(combined.messages[0], guestMessage);
  assert.deepEqual(createBoardSelection(combined.board, bounds).selection, historical);
  assert.deepEqual(mergeGuestWorkspace(merged, guest), merged);
  assert.deepEqual(JSON.parse(saved[workbenchKey]).sessions[lesson.id].board, accountBoard);
});

test("游客复习导入合并评级历史，沿用最新评级的 FSRS 状态并可继续复习", async context => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T00:00:00Z") });
  useWorkspaceFixture();
  const owner = crypto.randomUUID();
  const node = getConcept("substitution");
  const grade = (rating, id, expected, recall) =>
    rateReview(node, rating, recall, id, expected, { timeMs: 4200, prompts: 0, skipped: false });
  const readReviews = () => ({ [reviewsKey]: readPart(reviewsKey) });
  const history = parts => JSON.parse(parts[reviewsKey])[node.id];
  const firstGuest = crypto.randomUUID();
  const accountAttempt = crypto.randomUUID();
  const lastGuest = crypto.randomUUID();
  const firstDue = await grade(2, firstGuest, null, "游客第一次重讲");
  const earlierGuest = readReviews();

  context.mock.timers.tick(24 * 60 * 60 * 1000);
  switchWorkspace(owner);
  const accountDue = await grade(3, accountAttempt, null, "账户第一次重讲");
  const earlierAccount = readReviews();
  const olderImport = history(mergeGuestWorkspace(earlierAccount, earlierGuest));
  assert.equal(olderImport.history.at(-1).dueAt, accountDue);
  assert.deepEqual(olderImport.card, history(earlierAccount).card);

  context.mock.timers.tick(24 * 60 * 60 * 1000);
  switchWorkspace(null);
  const guestDue = await grade(4, lastGuest, firstGuest, "游客第二次重讲");
  const guest = readReviews();

  switchWorkspace(owner);
  const merged = mergeGuestWorkspace(earlierAccount, guest);
  const record = history(merged);
  assert.deepEqual(record.history.map(attempt => attempt.id), [firstGuest, accountAttempt, lastGuest]);
  assert.equal(record.history.at(-1).dueAt, guestDue);
  assert.deepEqual(record.card, history(guest).card);
  assert.equal(record.addedAt, history(guest).addedAt);
  assert.deepEqual(mergeGuestWorkspace(merged, guest), merged);

  writePart(reviewsKey, merged[reviewsKey]);
  assert.equal(await grade(2, firstGuest, lastGuest, "重放老请求"), firstDue);
  await assert.rejects(grade(4, crypto.randomUUID(), accountAttempt, "旧标签页的评级"), /其他窗口/);
  context.mock.timers.tick(24 * 60 * 60 * 1000);
  const next = crypto.randomUUID();
  await grade(3, next, lastGuest, "导入后继续重讲");
  const updated = readReviews();
  assert.deepEqual(history(updated).history.map(attempt => attempt.id), [firstGuest, accountAttempt, lastGuest, next]);
  assert.deepEqual(mergeGuestWorkspace(updated, guest), updated);
  switchWorkspace(null);
});

test("同一张复习卡同步冲突时整卡采用选中的版本，其他卡片仍可合并", () => {
  const addedAt = "2026-12-01T00:00:00.000Z";
  const nextLocal = "2026-12-05T00:00:00.000Z";
  const nextCloud = "2026-12-06T00:00:00.000Z";
  const baseCard = { addedAt, history: [], card: { stability: 1, difficulty: 5 } };
  const localCard = { addedAt, history: [{ id: "local-attempt", dueAt: nextLocal }], card: { ...baseCard.card, due: nextLocal, stability: 2 } };
  const cloudCard = { addedAt, history: [{ id: "cloud-attempt", dueAt: nextCloud }], card: { ...baseCard.card, due: nextCloud, difficulty: 6 } };
  const additionalLocal = { addedAt, history: [] };
  const additionalCloud = { addedAt: nextCloud, history: [] };
  const workspace = cards => ({ [reviewsKey]: JSON.stringify(cards) });
  const base = workspace({ substitution: baseCard });
  const local = workspace({ substitution: localCard, force: additionalLocal });
  const remote = workspace({ substitution: cloudCard, integration: additionalCloud });

  for (const [choice, selected] of [["local", localCard], ["remote", cloudCard]]) {
    const result = mergeWorkspace(base, local, remote, choice);
    assert.deepEqual(result.conflicts, [reviewsKey + "/substitution"]);
    assert.deepEqual(JSON.parse(result.parts[reviewsKey]), {
      substitution: selected, force: additionalLocal, integration: additionalCloud,
    });
  }
  const compatible = mergeWorkspace(base, workspace({ substitution: baseCard, force: additionalLocal }), remote);
  assert.deepEqual(compatible.conflicts, []);
  assert.deepEqual(JSON.parse(compatible.parts[reviewsKey]), { substitution: cloudCard, force: additionalLocal, integration: additionalCloud });
});

test("待补讲创建关联推导，重复开课继续原草稿，补讲通过后关闭卡点", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  useWorkspaceFixture();
  const found = analyze(demoFormula, "derivation").find(item => item.conceptId === "substitution");
  assert.ok(found);
  const report = {
    id: crypto.randomUUID(), name: "补讲验收", kind: "derivation", text: demoFormula,
    created: new Date().toISOString(), findings: [{ ...found, confirmed: true }],
  };
  const start = () => prepareSavedDiagnosticPractice(report.id, found.id);
  assert.equal(start(), null);
  saveReport(report);
  const queued = reviewRepairs([], [report], {});
  assert.deepEqual(queued[0].items[0].prepare, { reportId: report.id, findingId: found.id });
  assert.equal(prepareDiagnosticPractice(report, report.findings[0], () => false), null);
  assert.equal(readPart(workbenchKey), null);
  const [first, repeated] = await Promise.all([withDiagnosticPracticeLock(start), withDiagnosticPracticeLock(start)]);
  assert.match(first, /^\/learn\/kinetic-energy-theorem\?node=substitution#step-/);
  assert.equal(repeated, first);
  const session = JSON.parse(readPart(workbenchKey)).sessions[lesson.id];
  assert.equal(session.steps.length, 1);
  assert.equal(session.activeStep, session.steps[0].id);
  assert.ok(session.steps[0].text.includes(found.question));
  assert.equal(session.steps[0].outcome, undefined);
  assert.equal(first.endsWith(session.steps[0].id), true);
  assert.equal(patchFinding(report.id, found.id, { dismissed: true }), true);
  assert.equal(start(), null);
  assert.equal(patchFinding(report.id, found.id, { dismissed: false }), true);
  changeStep(lesson.id, session.activeStep, "formula", demoFormula);
  const submitted = JSON.parse(readPart(workbenchKey)).sessions[lesson.id].steps[0];
  assert.ok(submitTurn(lesson.id, submitted, correctDefinitions));
  context.mock.timers.tick(600);
  const completed = JSON.parse(readPart(workbenchKey)).sessions;
  assert.deepEqual(reviewRepairs([], JSON.parse(readPart(diagnosticsKey)), completed), []);
});

test("结束讲解只安排已有练习证据的概念，包含待补充与单步已验证部分", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  useWorkspaceFixture();
  const sessions = () => JSON.parse(readPart(workbenchKey)).sessions;
  const selected = { ...newStep(), text: "速度换元和合力分量", formula: demoFormula };
  const draft = { ...newStep(), text: "这里还要定积分" };
  const explanation = "在选定轴上讨论合力的分量，质量恒定。换元因为单位相同。";
  assert.ok(submitTurn(lesson.id, selected, explanation, undefined, { addStep: true }));
  await finishLessonReview(lesson.id);
  assert.equal(sessions()[lesson.id].finishedAt, undefined);
  assert.equal(readPart(reviewsKey), null);
  context.mock.timers.tick(600);
  updateSession(lesson.id, session => ({ ...session, steps: [...session.steps, draft] }));
  await finishLessonReview(lesson.id);
  const initial = JSON.parse(readPart(reviewsKey));
  assert.deepEqual(Object.keys(initial).sort(), ["force", "substitution"]);
  const automatic = reviewCards(sessions(), initial);
  assert.equal(automatic.find(item => item.node.id === "force").step.id, selected.id);
  const substitution = getConcept("substitution");
  const gap = automatic.find(item => item.node.id === substitution.id);
  assert.equal(gap.needsExplanation, true);
  assert.equal(gap.firstAutomatic, true);
  assert.equal(mapStatus(substitution, sessions()), "gap");
  const dueAt = await rateReview(substitution, 3, correctDefinitions, crypto.randomUUID(), null, { timeMs: 3500, prompts: 1, skipped: false });
  await finishLessonReview(lesson.id);
  const next = JSON.parse(readPart(reviewsKey));
  assert.equal(next.substitution.history.length, 1);
  assert.equal(next.substitution.history[0].dueAt, dueAt);
  assert.equal(reviewCards(sessions(), next).find(item => item.node.id === substitution.id).firstAutomatic, false);
  assert.equal(mapStatus(substitution, sessions()), "gap");

  assert.ok(submitTurn("work", { ...newStep(), text: "请直接给我标准推导。" }, "请直接给我标准推导。", undefined, { addStep: true }));
  context.mock.timers.tick(600);
  await finishLessonReview("work");
  assert.equal(JSON.parse(readPart(reviewsKey)).work, undefined);
});

test("旧消息和自己的输入不会清除最新追问的未读标记", () => {
  const step = newStep();
  const messages = [
    { id: "old", role: "student", step, index: 0, text: "为什么可以换元？" },
    { id: "new", role: "student", step, index: 0, text: "试着先写出时间微元。" },
    { id: "user", role: "user", step, index: 0, text: "我试试看。" },
  ];
  const session = { ...emptySession, messages, seenMessage: "old" };
  assert.equal(acknowledgeStudentReply(session, "old"), session);
  assert.equal(acknowledgeStudentReply(session, "user"), session);
  const read = acknowledgeStudentReply(session, "new");
  assert.equal(read.seenMessage, "new");
  assert.equal(acknowledgeStudentReply(read, "new"), read);
});

test("恢复未发送草稿时保留原版本和当前输入，拒绝写入已改版的目标", () => {
  const previous = newStep();
  const current = { ...previous, revision: 2 };
  const original = "旧版草稿";
  const source = { ...emptySession, steps: [current], drafts: { [chatDraftKey(previous)]: original } };
  const restored = updateChatDraft(source, current, original, true);
  assert.equal(restored.drafts[chatDraftKey(previous)], original);
  assert.equal(restored.drafts[chatDraftKey(current)], original);
  const edited = updateChatDraft(restored, current, "新版写到一半");
  assert.equal(updateChatDraft(edited, current, original, true), edited);
  assert.equal(updateChatDraft(source, { ...previous, revision: 3 }, original, true), source);
});

for (const [name, explanation, hint, formula = demoFormula] of [
  ["只陈述换元结果", "我把 a dx 换成了 v dv。", "substitution"],
  ["只凭单位相同", "两边的单位相同，所以可以替换。", "units-alone"],
  ["只提及链式法则", namesOnly, "substitution"],
  ["先提到单位、再给出正确定义", "单位相同只是必要条件。" + correctDefinitions, "understood"],
  ["直接使用微分定义", correctDefinitions, "understood"],
  ["从导数定义建立同一时间微元", "由 v=dx/dt 和 a=dv/dt，在同一时间微元中乘以 dt 可得。", "understood"],
  ["有可微条件和链式等式", "速度能写成位置的可微函数时，dv/dt=(dv/dx)(dx/dt)=v dv/dx。", "understood"],
  ["带 LaTeX 分式的链式等式", String.raw`速度可微时 \dfrac{\mathrm{d}v}{\mathrm{d}t}=v\,\dfrac{\mathrm{d}v}{\mathrm{d}x}。`, "understood"],
  ["不可微处误用链式法则", "速度不可微时有 dv/dt=v dv/dx。", "substitution"],
  ["链式等式多出一项", "速度可微时有 a=v dv/dx + 2。", "substitution"],
  ["否定微分定义", "位移微分不是 vdt，速度微分等于 adt。", "substitution"],
  ["索要答案", "先给我标准推导，我照着写。", "answer-request"],
  ["遗漏质量因子", correctDefinitions, "dimension", "ma dx=v dv"],
  ["速度次数错误", correctDefinitions, "dimension", "ma dx=mv^2 dv"],
  ["静止误推出零功", "初速度为零，所以合力做功为零。", "limit"],
]) {
  test(name, () => {
    const result = evaluate(lesson.id, formula, explanation, "速度换元");
    assert.equal(result.hint, hint);
    assert.equal(result.outcome, hint === "understood" ? "explained" : "needs-explanation");
    assert.deepEqual(result.evidence, hint === "understood" ? ["substitution"] : []);
  });
}

test("图谱、作业诊断、重讲排期与历史公式使用同一步骤版本", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  useWorkspaceFixture();
  const sessions = () => JSON.parse(readPart(workbenchKey)).sessions;
  const current = () => sessions()[lesson.id];
  const concept = getConcept("substitution");
  const step = { ...newStep(), text: "速度换元", formula: demoFormula };
  assert.ok(submitTurn(lesson.id, step, namesOnly, undefined, { addStep: true }));
  context.mock.timers.tick(600);
  assert.equal(mapStatus(concept, sessions()), "gap");
  addReviews([concept]);
  const gapCard = reviewCards(sessions(), JSON.parse(readPart(reviewsKey))).find(item => item.node.id === concept.id);
  assert.equal(gapCard.step.revision, step.revision);
  assert.equal(gapCard.needsExplanation, true);
  assert.equal(gapCard.priorTurn, undefined);

  const finding = analyze(demoFormula, "derivation").find(item => item.conceptId === concept.id);
  assert.ok(finding);
  const report = { id: "replay-homework", name: "动能定理验收样例", findings: [{ ...finding, confirmed: true, stepId: step.id }] };
  assert.equal(diagnosticFindings([report], sessions())[0].open, true);
  const plan = buildExamPlan(2, 85, sessions(), new Set([concept.id]), new Set());
  assert.ok(plan.used <= 120);
  assert.equal(plan.steps.find(({ node }) => node.id === concept.id)?.status, "gap");
  const positions = new Map(plan.steps.map(({ node }, index) => [node.id, index]));
  for (const { from, to } of links) {
    if (positions.has(from) && positions.has(to)) assert.ok(positions.get(from) < positions.get(to));
  }

  assert.ok(submitTurn(lesson.id, current().steps[0], "单位相同只是必要条件。" + correctDefinitions));
  context.mock.timers.tick(600);
  assert.equal(mapStatus(concept, sessions()), "verified");
  assert.notEqual(mapStatus(getConcept(lesson.id), sessions()), "verified");
  assert.equal(diagnosticFindings([report], sessions())[0].open, false);
  assert.match(listeningMarkdown(lesson, current()), /\?turn=/);
  assert.equal(conceptLessonHref(concept, current().steps[0]), "/learn/kinetic-energy-theorem?node=substitution#step-" + step.id);
  addReviews([concept]);
  const card = reviewCards(sessions(), JSON.parse(readPart(reviewsKey))).find(item => item.node.id === concept.id);
  const due = await rateReview(concept, 3, correctDefinitions, crypto.randomUUID(), card.lastAttempt, { timeMs: 6000, prompts: 0, skipped: false });
  assert.ok(Date.parse(due) > Date.now());
  const repairedPlan = buildExamPlan(2, 85, sessions(), new Set(), new Set());
  assert.ok(!repairedPlan.steps.some(({ node }) => node.id === concept.id));
  const duePlan = buildExamPlan(2, 85, sessions(), new Set(), new Set([concept.id]));
  assert.equal(duePlan.steps.find(({ node }) => node.id === concept.id)?.status, "due");

  assert.ok(submitTurn(lesson.id, current().steps[0], correctDefinitions));
  changeStep(lesson.id, step.id, "formula", "ma dx=mv^2 dv");
  context.mock.timers.tick(600);
  assert.equal(mapStatus(concept, sessions()), "untested");
  assert.equal(current().steps[0].revision, step.revision + 1);
  assert.equal(current().messages.at(-1).step.formula, demoFormula);
  assert.equal(current().messages.at(-1).step.revision, step.revision);
  const archivedCard = reviewCards(sessions(), JSON.parse(readPart(reviewsKey))).find(item => item.node.id === concept.id);
  assert.equal(archivedCard.step.revision, step.revision);
  assert.equal(archivedCard.step.formula, demoFormula);
  assert.equal(archivedCard.priorTurn, current().messages.at(-1).id);
  assert.equal(archivedCard.needsExplanation, false);
  assert.equal(archivedCard.dueAt, due);
  assert.equal(conceptLessonHref(concept, archivedCard.step, archivedCard.priorTurn),
    "/learn/kinetic-energy-theorem?node=substitution&turn=" + archivedCard.priorTurn + "#step-" + step.id);
  assert.equal(diagnosticFindings([report], sessions())[0].open, true);
  switchWorkspace(crypto.randomUUID());
  assert.equal(readPart(workbenchKey), null);
  switchWorkspace(null);
  assert.equal(current().steps[0].revision, step.revision + 1);
});

test("联网回执证据不足时，保留原卡点及提交版本", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  useWorkspaceFixture();
  const owner = crypto.randomUUID();
  switchWorkspace(owner);
  const current = () => JSON.parse(readPart(workbenchKey)).sessions[lesson.id];
  const step = { ...newStep(), text: "速度换元", formula: demoFormula };
  const node = getConcept("substitution");
  assert.ok(submitTurn(lesson.id, step, "单位相同。", undefined, { addStep: true }));
  context.mock.timers.tick(600);
  assert.equal(current().steps[0].gap, "substitution");
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/tutor");
    const turn = JSON.parse(options.body);
    assert.equal(turn.expectedOwner, owner);
    assert.equal(turn.stepId, step.id);
    return Response.json({ requestId: turn.requestId,
      reply: { outcome: "unverified", hint: "substitution", evidence: [], text: "这一步用了哪个定义？", role: "strict", mode: "model" } });
  });
  assert.ok(submitTurn(lesson.id, current().steps[0], correctDefinitions, { mode: "model", role: "strict" }));
  for (let tick = 0; tick < 10 && current().pending; tick++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().pending, null);
  assert.equal(current().messages.at(-1).assessment.outcome, "unverified");
  assert.equal(current().steps[0].gap, "substitution");
  assert.equal(mapStatus(node, { [lesson.id]: current() }), "gap");
  switchWorkspace(null);
});

test("同步超时会保留请求 ID，重连后继续保存，退出等待有界", async context => {
  useWorkspaceFixture();
  const { accountAction, checkAccount, resolveWorkspace, syncWorkspace, syncedWorkbenchRevision, workspaceBackup } = loadSource("../lib/account-sync.ts");
  const account = { id: crypto.randomUUID(), email: "student@example.test" };
  const sessionData = new Map();
  globalThis.sessionStorage = {
    getItem: key => sessionData.get(key) ?? null,
    setItem: (key, value) => sessionData.set(key, value),
  };
  const signals = new Map();
  context.mock.method(AbortSignal, "timeout", milliseconds => {
    assert.ok(milliseconds > 0 && milliseconds <= 30_000);
    const controller = new AbortController();
    signals.set(controller.signal, controller);
    return controller.signal;
  });
  let remote = { revision: 0, parts: {} };
  let phase = "online";
  let delayed;
  const writes = new Map();
  const ids = [];
  const waitForTimeout = signal => {
    delayed = signals.get(signal);
    assert.ok(delayed);
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  };
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/api/account/session") {
      if (options.method === "POST") {
        assert.equal(JSON.parse(options.body).action, "logout");
        return Response.json({ enabled: true, account: null });
      }
      if (phase === "auth-unavailable") return Response.json({ message: "账户服务暂时不可用" }, { status: 503 });
      return Response.json({ enabled: true, account });
    }
    assert.equal(new URL(url, window.location.origin).searchParams.get("owner"), account.id);
    if (options.method !== "PUT") return phase === "hold-read" ? waitForTimeout(options.signal) : Response.json(remote);
    const request = JSON.parse(options.body);
    ids.push(request.requestId);
    const recorded = writes.get(request.requestId);
    if (recorded) return Response.json({ kind: "replay", writtenRevision: recorded, ...remote });
    assert.equal(request.baseRevision, remote.revision);
    remote = { revision: remote.revision + 1, parts: request.parts };
    writes.set(request.requestId, remote.revision);
    if (phase === "lose-ack") return waitForTimeout(options.signal);
    return Response.json({ kind: "saved", writtenRevision: remote.revision, ...remote });
  });

  await checkAccount();
  await syncWorkspace();
  assert.equal(workspaceOwner(), account.id);
  phase = "lose-ack";
  const one = JSON.stringify({ version: 1, theme: "dark", sessions: {} });
  writePart(workbenchKey, one);
  const pending = syncWorkspace();
  for (let tick = 0; tick < 10 && !delayed; tick++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(delayed);
  delayed.abort(new DOMException("timeout fixture", "TimeoutError"));
  await pending;
  assert.equal(remote.revision, 1);
  assert.equal(readPart(workbenchKey), one);
  const persisted = JSON.parse(sessionData.get("feynman-account-sync:" + account.id));
  assert.equal(persisted.pending.requestId, ids[0]);

  phase = "auth-unavailable";
  await checkAccount();
  assert.equal(workspaceOwner(), account.id);
  const two = JSON.stringify({ version: 1, theme: "light", sessions: {}, lastLesson: lesson.id });
  writePart(workbenchKey, two);
  phase = "online";
  assert.equal(await syncedWorkbenchRevision(account.id), 2);
  assert.deepEqual(ids.slice(0, 2), [persisted.pending.requestId, persisted.pending.requestId]);
  assert.equal(remote.parts[workbenchKey], two);
  assert.equal(writes.size, 2);

  const addedAt = "2026-12-01T00:00:00Z";
  const cloudDue = "2026-12-05T00:00:00Z";
  const localDue = "2026-12-04T00:00:00Z";
  const baseReview = { addedAt, history: [], card: { stability: 1, difficulty: 5 } };
  const mine = { ...baseReview, card: { ...baseReview.card, due: localDue, stability: 2 }, history: [{ id: "my-rating", dueAt: localDue }] };
  const theirs = { ...baseReview, card: { ...baseReview.card, due: cloudDue, difficulty: 6 }, history: [{ id: "their-rating", dueAt: cloudDue }] };
  writePart(reviewsKey, JSON.stringify({ substitution: baseReview }));
  await syncWorkspace();
  const localReviews = JSON.stringify({ substitution: mine, force: { addedAt, history: [] } });
  const cloudReviews = JSON.stringify({ substitution: theirs });
  writePart(reviewsKey, localReviews);
  remote = { revision: remote.revision + 1, parts: { ...remote.parts, [reviewsKey]: cloudReviews } };
  const preConflictRevision = remote.revision;
  await syncWorkspace();
  assert.equal(remote.revision, preConflictRevision);
  assert.equal(readPart(reviewsKey), localReviews);
  resolveWorkspace("remote");
  await syncWorkspace();
  const combined = { substitution: theirs, force: { addedAt, history: [] } };
  assert.deepEqual(JSON.parse(readPart(reviewsKey)), combined);
  assert.deepEqual(JSON.parse(remote.parts[reviewsKey]), combined);
  assert.equal(JSON.parse(workspaceBackup())[reviewsKey], localReviews);

  phase = "hold-read";
  delayed = undefined;
  const blockedSync = syncWorkspace();
  const logout = accountAction("logout");
  assert.ok(delayed);
  delayed.abort(new DOMException("timeout fixture", "TimeoutError"));
  await Promise.all([blockedSync, logout]);
  assert.equal(workspaceOwner(), null);
  assert.equal(localStorage.getItem("feynman-account:" + account.id + ":" + workbenchKey), two);
});

test("笔记草稿按账户恢复，外部文件在提交前变化时取消写入", async () => {
  useWorkspaceFixture();
  const { notebookOwner, persistNotebookEdit, readNotebookEdit, writeVaultFile } = loadSource("../lib/obsidian-vault.ts");
  const values = new Map();
  globalThis.sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const guest = notebookOwner();
  const unfinished = { path: "测试笔记.md", original: "上次保存", text: "刷新后继续写" };
  assert.ok(persistNotebookEdit(guest, unfinished));
  switchWorkspace(crypto.randomUUID());
  assert.equal(readNotebookEdit(notebookOwner()), undefined);
  assert.throws(() => readNotebookEdit(guest), /工作区已经切换/);
  switchWorkspace(null);
  assert.deepEqual(readNotebookEdit(guest), unfinished);

  let disk = unfinished.original;
  let externalEdit = true;
  let aborted = 0;
  const file = {
    async getFile() { return new File([disk], unfinished.path); },
    async createWritable(options) {
      assert.equal(options.mode, "exclusive");
      let staged;
      return {
        async write(text) { staged = text; if (externalEdit) disk = "另一个程序刚保存"; },
        async close() { disk = staged; },
        async abort() { aborted++; },
      };
    },
  };
  const directory = { getFileHandle: async () => file };
  await assert.rejects(writeVaultFile(directory, unfinished.path, unfinished.original, unfinished.text), /保存期间已修改/);
  assert.equal(disk, "另一个程序刚保存");
  assert.equal(aborted, 1);
  assert.deepEqual(readNotebookEdit(guest), unfinished);
  externalEdit = false;
  await assert.rejects(writeVaultFile(directory, unfinished.path, disk, unfinished.text, async () => {
    throw new Error("同步目录已经更换");
  }), /同步目录已经更换/);
  assert.equal(aborted, 2);
  await writeVaultFile(directory, unfinished.path, disk, unfinished.text);
  assert.equal(disk, unfinished.text);
  assert.ok(persistNotebookEdit(guest));
  assert.equal(readNotebookEdit(guest), undefined);
});


test("graph layout is deterministic, layered and free of overlaps", () => {
  const nodes = ["a", "b", "c", "d", "e", "f"].map(id => ({ id }));
  const edges = [{ from: "a", to: "d" }, { from: "b", to: "d" }, { from: "c", to: "d", kind: "cross" }, { from: "d", to: "e" }, { from: "d", to: "f", kind: "related" }];
  const options = { width: 240, layerGap: 78, nodeGap: 76, padding: 34 };
  const first = forceLayout(nodes, edges, options);
  const second = forceLayout(nodes, edges, options);
  assert.deepEqual([...first.points], [...second.points]);
  for (const edge of edges.filter(item => item.kind !== "related")) {
    assert.ok(first.points.get(edge.from).y < first.points.get(edge.to).y, "先修节点应在后继之上");
  }
  const list = [...first.points.values()];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (list[i].y === list[j].y) assert.ok(Math.abs(list[i].x - list[j].x) >= 75, "同一行节点间距不足");
    assert.ok(list[i].x >= 34 && list[i].x <= 206);
  }
  const tall = forceLayout(["a", "b", "c", "d", "e", "f", "g"].map(id => ({ id })), [], options);
  assert.ok(new Set([...tall.points.values()].map(point => point.y)).size > 1, "一行放不下时应折行");
  assert.ok(tall.height > forceLayout([{ id: "a" }], [], options).height - 1);
  assert.deepEqual([...neighborhood("d", edges, 1)].sort(), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual([...neighborhood("a", edges, 1)].sort(), ["a", "d"]);
  assert.deepEqual([...neighborhood("a", edges, 2)].sort(), ["a", "b", "c", "d", "e", "f"]);
});

test("free-writing notes flag unsupported steps and drop marks when the sentence changes", () => {
  const text = "质量恒定的物体沿直线运动。\n$dW = F\\,dx = ma\\,dx = mv\\,dv$\n因为在同一时间微元里 $dx=v\\,dt$，$dv=a\\,dt$，所以 $a\\,dx=v\\,dv$。";
  const marks = analyzeNotesLocal(lesson.id, text, "strict");
  assert.equal(marks.length, 1);
  assert.ok(marks[0].quote.includes("mv"));
  assert.ok(marks[0].question.length > 4);
  assert.equal(locateMarks(text, marks).length, 1);
  assert.equal(locateMarks(text.replace("mv\\,dv", "mv\\,dv，因为链式法则"), marks).length, 0);
  assert.deepEqual(validateModelMarks(text, [{ quote: "不存在的句子", question: "为什么？" }, { quote: "质量恒定的物体沿直线运动。", question: "质量为什么恒定？", hint: "assumptions" }]).map(mark => mark.quote), ["质量恒定的物体沿直线运动。"]);
  assert.equal(notesToSteps("第一段\n第二行\n\n$$x=1$$").length, 2);
  assert.equal(stepMarkdown({ text: "说明", formula: "x=1" }), "说明\n\n$$x=1$$");
  assert.equal(stepMarkdown({ text: "说明 $x=1$", formula: "x=1" }), "说明 $x=1$");
});

test("agent actions are validated and local tools work offline", () => {
  const actions = normalizeActions([
    { tool: "add_review", conceptId: "force" },
    { tool: "add_review", conceptId: "nope" },
    { tool: "delete_everything", text: "x" },
    { tool: "edit_relation", from: "chain-rule", to: "substitution", kind: "related", note: "" },
    { tool: "edit_relation", from: "force", to: "work", kind: "related" },
    { tool: "append_note", text: "  " },
  ]);
  assert.deepEqual(actions.map(action => action.tool), ["add_review", "edit_relation"]);
  const context = { lessonId: lesson.id, notes: "质量恒定。\n质量恒定。\n$F=ma$", role: "strict", now: Date.now(), concepts: [{ id: "force", title: "合力分量", status: "gap" }], relations: [] };
  const plan = localAgent("请制定今日复习计划", context);
  assert.equal(plan.actions[0].tool, "plan_item");
  assert.equal(plan.actions[0].conceptId, "force");
  const organized = organizeNotesLocal(context.notes, lesson.id, "strict");
  assert.match(organized, /## 关键公式/);
  assert.equal((organized.match(/质量恒定/g) ?? []).length, 1);
  assert.equal(localAgent("随便聊聊", context).actions.length, 0);
});

test("daily plan is keyed by local date and personas have prompts", () => {
  assert.match(localDateKey(Date.UTC(2026, 11, 2, 12)), /^2026-12-0[23]$/);
  const card = (id, due, gap) => ({ node: { id }, dueAt: due, needsExplanation: gap, reviewed: true });
  const now = Date.parse("2026-12-02T08:00:00Z");
  const plan = buildDailyPlan([card("a", "2026-12-01T00:00:00Z", false), card("b", "2026-12-09T00:00:00Z", false), card("c", "2026-12-02T00:00:00Z", true)], now);
  assert.deepEqual(plan.items.map(item => item.conceptId), ["c", "a", "b"]);
  for (const role of ["novice", "strict", "careless", "historian"]) {
    assert.ok(personas[role].persona.length > 40);
    assert.match(personaPrompt(role, { analysis: true, tools: true }), /quote/);
  }
  assert.equal(modelProviders.openai.defaultModel, "gpt-6-luna");
  assert.ok(modelProviders.deepseek.models.some(model => model.id === "deepseek-flash"));
});

test("arena debate pairs both sides' quoted evidence per criterion", () => {
  const duel = {
    lesson: "kinetic-energy-theorem", otherScore: 33,
    result: { score: 67, abstained: false, citations: [
      { criterion: "force", quote: "质量恒定，沿运动轴取合力分量。", step: "s1", turn: "t1", revision: 2 },
      { criterion: "substitution", quote: "同一时间微元里 dx=v dt，dv=a dt。", step: "s2", turn: "t2", revision: 1 },
    ] },
    otherCitations: [{ criterion: "integration", quote: "上下限对应初末状态，结果是动能差。" }],
  };
  const lines = buildDebate(duel);
  assert.ok(lines.some(line => line.side === "mine" && line.quote?.includes("质量恒定") && line.turn === "t1"));
  assert.ok(lines.some(line => line.side === "theirs" && line.quote?.includes("上下限")));
  assert.ok(lines.some(line => line.side === "judge" && line.text.includes("这一点对方有依据") && line.text.includes("我方需要补讲")));
  assert.match(lines.at(-1).text, /我方 67 分，对方 33 分，我方获胜/);
  assert.ok(lines.filter(line => line.side === "theirs").every(line => !line.turn && !line.step));
  assert.deepEqual(buildDebate({ ...duel, otherCitations: null }), []);
});

test("caret formula lookup finds inline and display formulas", () => {
  const text = "动能 $E_k=\\tfrac12mv^2$ 与\n$$W=\\int F\\,dx$$";
  assert.equal(formulaAt(text, 0), undefined);
  assert.equal(formulaAt(text, 6)?.source, "E_k=\\tfrac12mv^2");
  assert.equal(formulaAt(text, 6)?.display, false);
  assert.equal(formulaAt(text, text.length - 4)?.display, true);
  assert.equal(formulaAt(text, text.indexOf(" 与"))?.source, "E_k=\\tfrac12mv^2");
  assert.equal(formulaAt(text, text.indexOf(" 与") + 1), undefined);
});
