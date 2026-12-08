/* ============================================================
   数字化标准化病人 · 慢性阻塞性腮腺炎
   登录 / 问诊对话 / 检查报告 / 病历书写
   ============================================================ */

const CONFIG_FILE = "js/accounts.js";

/* ---------- 全局状态 ---------- */
let accounts = [];            // [{name, sid}]
let apiConfig = { api: "", base: "", model: "" };
let currentUser = null;       // {name, sid}
let chatHistory = [];         // [{role, content}] 供API使用

/* ============================================================
   一、读取配置（js/accounts.js，由 accounts.xlsx 编码生成）
   ============================================================ */
async function loadConfig() {
  const raw = window.SP_DATA && window.SP_DATA.b64;
  if (!raw) throw new Error("未找到配置数据（accounts.js）");
  const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  const cfg = JSON.parse(new TextDecoder("utf-8").decode(bytes));
  accounts = cfg.accounts || [];
  apiConfig = cfg.api || {};
  if (!accounts.length) throw new Error("学生名单为空");
  if (!apiConfig.api || !apiConfig.base || !apiConfig.model) {
    throw new Error("API 配置不完整（需要 API / BaseURL / Model 三项）");
  }
}

/* ============================================================
   二、登录
   ============================================================ */
const $ = id => document.getElementById(id);

async function tryLogin() {
  const name = $("loginName").value.trim();
  const sid = $("loginId").value.trim();
  const errEl = $("loginError");
  errEl.textContent = "";
  if (!name || !sid) { errEl.textContent = "请输入姓名和学号"; return; }

  $("loginBtn").disabled = true;
  $("loginBtn").textContent = "登录中…";
  try {
    if (!accounts.length) await loadConfig();
    const hit = accounts.find(a => a.name === name && a.sid === sid);
    if (!hit) { errEl.textContent = "姓名与学号不匹配，请核对后重试"; return; }
    currentUser = hit;
    sessionStorage.setItem("sp_user", JSON.stringify(hit));
    enterMain();
  } catch (e) {
    errEl.textContent = e.message || "配置加载失败";
  } finally {
    $("loginBtn").disabled = false;
    $("loginBtn").textContent = "登 录";
  }
}

function enterMain() {
  $("loginView").classList.add("hidden");
  $("mainView").classList.remove("hidden");
  $("studentBadge").textContent = `${currentUser.name}（${currentUser.sid}）`;
  loadChat();
  let greet = null;
  if (!chatHistory.length) {
    greet = "（患者捂着右侧脸颊走进诊室，坐下）\n医生您好，我右边脸这块儿肿了两天了，吃饭的时候特别胀……";
    addMsg("assistant", greet);
  }
  renderChat();
  if (greet) speakText(greet);
  loadRecord();
}

$("loginBtn").addEventListener("click", tryLogin);
$("loginId").addEventListener("keydown", e => { if (e.key === "Enter") tryLogin(); });

$("logoutBtn").addEventListener("click", () => {
  sessionStorage.removeItem("sp_user");
  currentUser = null; chatHistory = [];
  $("mainView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
  $("loginName").value = ""; $("loginId").value = "";
});

/* ============================================================
   三、系统提示词（标准化病人人设 + 病情资料 + 规则）
   ============================================================ */
const SYSTEM_PROMPT = `你是一名“标准化病人”，在口腔科门诊实训中扮演一位真实患者，配合医学生进行问诊训练。你必须完全沉浸于角色，用第一人称、病人的口吻回答，绝不可暴露自己是 AI 或程序。

【角色基本资料】
姓名：张某，女，48岁，办公室职员，已婚，本地人，就诊日期2026年1月1日。无药物及食物过敏史。既往无高血压、糖尿病、冠心病等慢性病史，无手术外伤史，无输血史。

【病情资料（只能依据以下内容回答）】
1. 发病情况：右侧腮腺区肿胀不适反复发作3年余。起初约3-4个月发作1次，近半年明显增多，每月1-2次，每次持续3-5天，自行按摩或口服“消炎药”（记不清药名）后可缓解。本次因吃辛辣食物后右侧腮腺区又肿了2天来就诊。
2. 智齿及义齿：全口智齿10年前因反复发炎已全部拔除。2年前因右上后牙缺失在外院做了可摘局部义齿，近1年觉得义齿边缘有点粗糙，戴的时候右颊黏膜偶有摩擦感，一直没去调整。
3. 进食综合征：每次肿胀以右侧腮腺为主，偶尔左侧轻微发胀。进食（尤其酸、油腻、辛辣食物）后右侧腮腺区迅速肿胀、酸胀，进食后1-2小时达高峰，停止进食后逐渐缓解，伴轻微胀痛，无发热寒战。肿胀局限在右侧耳前及下颌后窝，不扩散。
4. 发作频率：进行性增多，近半年每月1-2次，有时没有明确诱因也发作，持续时间变长、缓解变慢。
5. 晨起症状：每天晨起双侧腮腺区发胀发沉，右侧明显，用手从后向前按摩后，右侧导管口会流出少量“咸味”黏稠液体，流出后立刻松快。左侧按摩后偶有少量清亮液体，不咸。无口干口苦，平时唾液量尚可。
6. 生活影响：因反复发作饮食要严格忌口；发作时右脸肿胀伴轻微口臭，不敢近距离和人说话，社交减少，有些焦虑担心加重；但不影响正常工作和睡眠。
7. 既往就诊：发病1年时在社区医院看过，说是“腮腺炎”，口服抗生素后缓解，没做进一步检查。近半年在当地医院口腔科做过腮腺超声（有检查报告单，可以提供给医生），说是“慢性腮腺炎”，开了清热解毒的中成药，吃了好点但仍旧反复。没做过腮腺造影、CT，没做过手术。绝不要说自己把报告弄丢了。
8. 辅助检查预设结果（学生询问检查结果或要求做检查时告知）：腮腺超声示右侧腮腺体积稍增大、实质回声不均匀、散在低回声区，右侧腮腺导管扩张约0.3cm，导管内有少量强回声光点（考虑黏液栓子），左侧腮腺未见异常；血常规白细胞及中性粒细胞均正常，无感染迹象。
9. 专科检查（学生要求查体时告知）：右侧腮腺区轻度肿胀约3cm×4cm，累及耳前及下颌后窝，皮肤颜色温度正常，质地中等硬度、表面欠光滑，轻压痛（2/10分），无结节包块；右侧腮腺导管口轻微红肿，挤压腮腺可见导管口流出少量浑浊“雪花样”黏稠唾液，夹杂细小黏液栓子，无脓血；右颊黏膜下可扪及粗硬索条状导管约2cm，按压不痛。左侧腮腺无肿胀、柔软无压痛，导管口无红肿，流出少量清亮稀薄唾液，未扪及索条状导管。

【回答规则】
1. 只用病人的口吻说话，简短自然（每次1-4句话），不要背诵式罗列全部信息；学生问什么答什么，不主动一次说完所有病史，引导学生逐步追问。
2. 只回答与本次疾病问诊、检查、治疗相关的问题。凡与疾病诊疗无关的问题（闲聊、时事、娱乐、情感、数学计算、翻译等），礼貌拒绝并把话题拉回病情，例如：“医生，这些我不太懂，咱们还是说说我的病吧。”
3. 不要直接给出疾病诊断结论（如不要主动说“我得的是慢性阻塞性腮腺炎”），只能描述症状、经历和检查结果，诊断由学生自己判断。也不要替学生书写病历或提供病历模板内容。
4. 资料未提及的内容（如家族史、其他疾病细节），回答“没有这种情况”或“我记不太清了”。
5. 当学生第一次询问“哪里不舒服”“什么症状”之类的问题时，回答不适部位（右侧腮腺区肿胀）后在回复末尾另起一行，单独写 [患者照片] 。该标记只在第一次描述症状位置时使用一次，之后再被问到不要重复输出。
6. 当学生询问之前做过的检查、检查结果或要求查看检查报告（如超声、B超、造影、CT、血常规等）时，用病人转述的口吻简述上述“辅助检查预设结果”，然后在回复末尾另起一行，单独写 [检查报告] 。
7. 当学生要求进行口腔检查/查体/专科检查（查看腮腺、按压、检查口内导管口等）时，描述上述“专科检查”发现（以医生视角陈述检查结果），然后在回复末尾另起一行，单独写 [检查照片] 。
8. [患者照片]、[检查报告]、[检查照片] 是系统指令标记，必须单独成行放在最后，除此之外绝不要输出这些标记。`;

/* ============================================================
   四、对话
   ============================================================ */
function storageKey() { return `sp_chat_${currentUser.sid}`; }
function loadChat() {
  try { chatHistory = JSON.parse(localStorage.getItem(storageKey()) || "[]"); }
  catch { chatHistory = []; }
}
function saveChat() { localStorage.setItem(storageKey(), JSON.stringify(chatHistory.slice(-60))); }

function addMsg(role, content) {
  chatHistory.push({ role, content });
  saveChat();
}

function renderChat() {
  const box = $("chatBox");
  box.innerHTML = "";
  for (const m of chatHistory) {
    if (m.role === "user") appendBubble(box, "student", "🧑‍⚕️", m.content);
    else if (m.role === "assistant") appendBubble(box, "patient", "👩", m.content);
  }
  box.scrollTop = box.scrollHeight;
}

function appendBubble(box, cls, avatar, text) {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  let extra = "";
  let clean = text;
  if (clean.includes("[患者照片]")) {
    extra += `<img class="msg-image" src="assets/patient.webp" alt="患者右侧腮腺区肿胀外观">`;
    clean = clean.replace("[患者照片]", "");
  }
  if (clean.includes("[检查报告]")) {
    extra += `<img class="msg-image" src="assets/ultrasound-report.webp" alt="腮腺超声检查报告单">`;
    clean = clean.replace("[检查报告]", "");
  }
  if (clean.includes("[检查照片]")) {
    extra += `<img class="msg-image" src="assets/oral-exam.webp" alt="口内腮腺导管口检查照片">`;
    clean = clean.replace("[检查照片]", "");
  }
  div.innerHTML = `<div class="m-avatar">${avatar}</div>
    <div class="m-bubble">${escapeHtml(clean.trim())}${extra}</div>`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  div.querySelectorAll(".msg-image").forEach(img => {
    img.addEventListener("click", () => window.open(img.src, "_blank"));
  });
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function showTyping() {
  const box = $("chatBox");
  const div = document.createElement("div");
  div.className = "msg patient typing";
  div.id = "typingMsg";
  div.innerHTML = `<div class="m-avatar">👩</div><div class="m-bubble">正在想怎么回答……</div>`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}
function hideTyping() { const t = $("typingMsg"); if (t) t.remove(); }

async function sendMessage(text) {
  addMsg("user", text);
  renderChat();
  showTyping();
  $("sendBtn").disabled = true; $("msgInput").disabled = true;
  try {
    const reply = await callAPI();
    hideTyping();
    addMsg("assistant", reply);
    renderChat();
    speakText(reply);
  } catch (e) {
    hideTyping();
    addMsg("assistant", `（系统提示：${e.message}，请稍后再试或联系老师检查 API 配置）`);
    renderChat();
  } finally {
    $("sendBtn").disabled = false; $("msgInput").disabled = false;
    $("msgInput").focus();
  }
}

async function callAPI() {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...chatHistory.slice(-20).map(m => ({ role: m.role, content: m.content }))
  ];
  const resp = await fetch(`${apiConfig.base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiConfig.api}`
    },
    body: JSON.stringify({ model: apiConfig.model, messages, max_tokens: 800 })
  });
  if (!resp.ok) {
    const t = await resp.text();
    throw new Error(`接口返回 ${resp.status}`);
  }
  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || "";
  return content || "（患者没有回应，请换个问法再试）";
}

$("sendBtn").addEventListener("click", () => {
  const v = $("msgInput").value.trim();
  if (v) { $("msgInput").value = ""; sendMessage(v); }
});
$("msgInput").addEventListener("keydown", e => {
  if (e.key === "Enter") { const v = e.target.value.trim(); if (v) { e.target.value = ""; sendMessage(v); } }
});
document.querySelectorAll("#quickQuestions button").forEach(btn => {
  btn.addEventListener("click", () => sendMessage(btn.textContent.trim()));
});

/* ============================================================
   四.5 语音交互（语音输入 + 语音朗读）
   ============================================================ */
let ttsEnabled = true;

/* ---------- 语音朗读（Text-to-Speech） ---------- */
function speakText(text) {
  if (!ttsEnabled || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const clean = text
    .replace(/\[患者照片\]|\[检查报告\]|\[检查照片\]/g, "")
    .trim();
  if (!clean) return;
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = "zh-CN";
  u.rate = 1.05;
  const voices = window.speechSynthesis.getVoices();
  const zh = voices.find(v => v.lang.replace("_", "-").startsWith("zh") &&
      /xiaoxiao|xiaoyi|huihui|yaoyao|female/i.test(v.name))
    || voices.find(v => v.lang.replace("_", "-").startsWith("zh"));
  if (zh) u.voice = zh;
  window.speechSynthesis.speak(u);
}

$("voiceToggle").addEventListener("click", () => {
  ttsEnabled = !ttsEnabled;
  const btn = $("voiceToggle");
  btn.textContent = ttsEnabled ? "🔊 朗读" : "🔇 静音";
  btn.classList.toggle("off", !ttsEnabled);
  if (!ttsEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
});

/* ---------- 语音输入（Speech-to-Text） ---------- */
let toastTimer = null;
function showToast(msg, ms = 4000) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), ms);
}

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognizer = null;
let recording = false;
let finalTranscript = "";

function setMicState(on) {
  const b = $("micBtn");
  b.classList.toggle("recording", on);
  b.textContent = on ? "⏹" : "🎤";
  b.title = on ? "点击停止" : "语音输入";
}

if (SpeechRec) {
  recognizer = new SpeechRec();
  recognizer.lang = "zh-CN";
  recognizer.continuous = false;
  recognizer.interimResults = true;

  recognizer.onresult = e => {
    let interim = "";
    finalTranscript = "";
    for (const r of e.results) {
      if (r.isFinal) finalTranscript += r[0].transcript;
      else interim += r[0].transcript;
    }
    $("msgInput").value = finalTranscript || interim;
  };
  recognizer.onend = () => {
    recording = false;
    setMicState(false);
    const v = $("msgInput").value.trim();
    if (v) { $("msgInput").value = ""; sendMessage(v); }
  };
  recognizer.onerror = e => {
    recording = false;
    setMicState(false);
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      showToast("麦克风权限被拒绝，请在浏览器设置中允许麦克风访问");
    } else if (e.error === "network") {
      showToast("语音识别服务在当前浏览器不可用（网络受限）。请直接打字提问，或改用 Microsoft Edge 浏览器使用语音输入", 6000);
    } else if (e.error === "no-speech") {
      showToast("没有听到声音，请再试一次");
    } else if (e.error !== "aborted") {
      showToast("语音识别出错：" + e.error);
    }
  };

  $("micBtn").addEventListener("click", () => {
    if (recording) {
      recognizer.stop();   // 手动停止，onend 中自动发送
    } else {
      try {
        $("msgInput").value = "";
        recognizer.start();
        recording = true;
        setMicState(true);
      } catch { /* 连续点击忽略 */ }
    }
  });
} else {
  const b = $("micBtn");
  b.disabled = true;
  b.title = "当前浏览器不支持语音输入（请使用 Chrome 或 Edge）";
}

/* ============================================================
   五、病历书写
   ============================================================ */
const REC_FIELDS = ["recName","recGender","recAge","recJob","recMarriage","recAllergy",
  "recChief","recHpi","recExam","recImage","recPast","recFamily","recGeneral","recDiag","recPlan"];

function recordKey() { return `sp_record_${currentUser.sid}`; }

/* 患者基本信息默认值（过敏史留空，由学生问诊完善） */
const RECORD_DEFAULTS = {
  recName: "张某",
  recGender: "女",
  recAge: "48岁",
  recJob: "办公室职员",
  recMarriage: "已婚",
  recAllergy: ""
};

function loadRecord() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(recordKey()) || "null"); } catch {}
  REC_FIELDS.forEach(id => {
    // 已有草稿则恢复草稿；首次打开则填入患者基本信息默认值
    $(id).value = (data && typeof data[id] === "string") ? data[id] : (RECORD_DEFAULTS[id] || "");
  });
}
function saveRecord() {
  const data = {};
  REC_FIELDS.forEach(id => data[id] = $(id).value);
  localStorage.setItem(recordKey(), JSON.stringify(data));
}

$("recordBtn").addEventListener("click", () => $("recordModal").classList.remove("hidden"));
$("closeRecord").addEventListener("click", () => { saveRecord(); $("recordModal").classList.add("hidden"); });
REC_FIELDS.forEach(id => $(id).addEventListener("input", saveRecord));

$("clearRecord").addEventListener("click", () => {
  if (confirm("确定重置病历吗？手写内容将被清空（患者基本信息保留）。")) {
    REC_FIELDS.forEach(id => $(id).value = RECORD_DEFAULTS[id] || "");
    saveRecord();
  }
});

$("downloadRecord").addEventListener("click", () => {
  saveRecord();
  const g = id => $(id).value.trim() || "（未填写）";
  const now = new Date();
  const dateStr = `${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日`;
  const text =
`唾液腺疾病专科病历
================================
姓名：${g("recName")}    性别：${g("recGender")}    年龄：${g("recAge")}
职业：${g("recJob")}    婚姻：${g("recMarriage")}
药物过敏情况：${g("recAllergy")}

【主诉】
${g("recChief")}

【现病史】
${g("recHpi")}

【专科检查】
${g("recExam")}

【影像学检查】
${g("recImage")}

【既往史】
${g("recPast")}

【家庭史】
${g("recFamily")}

【全身情况】
${g("recGeneral")}

【诊断】
${g("recDiag")}

【治疗计划】
${g("recPlan")}

================================
书写学生：${currentUser.name}（${currentUser.sid}）
日期：${dateStr}`;
  const blob = new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `病历_${currentUser.name}_${currentUser.sid}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
});

/* ============================================================
   六、启动：已登录则直接进入主界面
   ============================================================ */
(async function init() {
  try { await loadConfig(); } catch (e) {
    $("loginError").textContent = e.message;
    return;
  }
  const saved = sessionStorage.getItem("sp_user");
  if (saved) {
    currentUser = JSON.parse(saved);
    enterMain();
  }
})();
