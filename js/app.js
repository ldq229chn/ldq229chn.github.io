/* ============================================================
   数字化标准化病人 · 慢性阻塞性腮腺炎  v3（低 token 版）
   登录 / 问诊对话 / 检查报告 / 病历书写

   —— 相比 v2 的 token 优化 ——
   1. 关闭推理模式（thinking: disabled）。deepseek-flash 默认 effort=high，
      会产生大量隐藏推理 token，实测单轮 96 → 23 token。
   2. 系统提示词拆分：辅助检查结果、专科检查所见、照片提示等长段落
      改为「按需注入」——只有学生问到相关问题时才随该轮请求发送。
   3. 图片改由本地关键词识别直接挂载，不再让模型输出 [标记]（省输出 token，
      也更稳定）。
   4. 无关问题本地拦截，不发请求。
   5. 历史窗口 20 条 → 10 条；max_tokens 800 → 180。
   6. 系统提示词保持静态且位于消息首位，利用服务端前缀缓存（实测命中约 40%）。
   ============================================================ */

/* ---------- 全局状态 ---------- */
let accounts = [];
let apiConfig = { api: "", base: "", model: "" };
let currentUser = null;
let chatHistory = [];          // [{role, content}]
let flagState = { photo: false, report: false, exam: false };
let usageStat = { calls: 0, prompt: 0, completion: 0, cached: 0, saved: 0 };
let loginTime = "";

const $ = id => document.getElementById(id);

/* ============================================================
   邮件配置（EmailJS）—— 移植自 qa_html/index22.html
   如需更换收件邮箱或模板，改这里即可。
   ============================================================ */
const MAIL_CONFIG = {
  enabled: true,                          // 设为 false 可整体关闭邮件功能
  publicKey: "ULE5P-Qr6l5z2JS6I",
  serviceId: "service_ytegvpa",
  templateId: "template_2uk5olr",
  targetEmail: "ldq229@163.com",          // 收件邮箱
  cooldownMinutes: 60                     // 同一账号的发送冷却时间（分钟）
};

// EmailJS 库可能被 CDN 拦截，准备两个备用源
const EMAILJS_CDN = [
  "https://cdn.jsdelivr.net/npm/emailjs-com@3/dist/email.min.js",
  "https://unpkg.com/emailjs-com@3/dist/email.min.js"
];

/* ============================================================
   一、读取配置（js/accounts.js）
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
    loginTime = new Date().toLocaleString("zh-CN");
    sessionStorage.setItem("sp_user", JSON.stringify(hit));
    sessionStorage.setItem("sp_login_time", loginTime);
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
  loginTime = sessionStorage.getItem("sp_login_time") || new Date().toLocaleString("zh-CN");
  sessionStorage.setItem("sp_login_time", loginTime);
  loadChat();
  loadFlags();
  loadUsage();
  if (!chatHistory.length) {
    addMsg("assistant", "（患者捂着右侧脸颊走进诊室，坐下）\n医生您好，我右边脸这块儿肿了两天了，吃饭的时候特别胀……");
  }
  renderChat();
  loadRecord();
  renderUsage();
}

$("loginBtn").addEventListener("click", tryLogin);
$("loginId").addEventListener("keydown", e => { if (e.key === "Enter") tryLogin(); });

$("logoutBtn").addEventListener("click", async () => {
  // 退出前先把问诊记录发给老师。
  // 必须等发送完成再清空状态：冷却期内的记录要在这里合并发出，
  // 提前清空 chatHistory / currentUser 会导致内容丢失。
  saveRecord();
  $("logoutBtn").disabled = true;
  await sendConsultationEmail("退出登录");
  $("logoutBtn").disabled = false;
  sessionStorage.removeItem("sp_user");
  sessionStorage.removeItem("sp_login_time");
  currentUser = null; chatHistory = [];
  $("mainView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
  $("loginName").value = ""; $("loginId").value = "";
});

/* ============================================================
   三、提示词：基础人设（静态，恒定发送 → 可被服务端缓存）
   ============================================================ */
const SYSTEM_PROMPT = `你是标准化病人，扮演口腔科门诊患者，用第一人称、病人口吻简短作答，绝不暴露AI或程序身份。

【患者】张某，女，48岁，办公室职员，已婚，本地人，就诊2026-01-01。无药物及食物过敏史；无高血压、糖尿病、冠心病等慢病；无手术外伤史、输血史。

【病史（只能依据以下内容回答）】
1. 右腮腺区肿胀反复发作3年余。初3-4个月发作1次，近半年每月1-2次，每次持续3-5天，自行按摩或口服"消炎药"（药名记不清）可缓解。本次吃辛辣食物后右腮腺区又肿了2天。
2. 全口智齿10年前因反复发炎已全部拔除。2年前右上后牙缺失，在外院做了可摘局部义齿；近1年觉义齿边缘粗糙，戴时右颊黏膜偶有摩擦感，一直未调整。
3. 每次肿胀以右侧腮腺为主，偶左侧轻微发胀。进食（尤其酸、油腻、辛辣）后右腮腺区迅速肿胀、酸胀，进食后1-2小时达高峰，停食后渐缓解，伴轻微胀痛，无发热寒战。肿胀限于右耳前及下颌后窝，不扩散。
4. 发作进行性增多，近半年每月1-2次，有时无明确诱因也发作，持续时间变长、缓解变慢。
5. 每天晨起双侧腮腺区发胀发沉，右侧明显；用手从后向前按摩后，右导管口流出少量"咸味"黏稠液体，流出后立刻松快。左侧按摩后偶有少量清亮液体，不咸。无口干口苦，唾液量尚可。
6. 因反复发作饮食需严格忌口；发作时右脸肿伴轻微口臭，不敢近距离说话，社交减少，有些焦虑担心加重；不影响正常工作与睡眠。
7. 发病1年时在社区医院看过，说是"腮腺炎"，口服抗生素后缓解，未进一步检查。近半年在当地医院口腔科做过腮腺超声（有报告单，可提供给医生），说是"慢性腮腺炎"，服清热解毒中成药，好转但仍反复。未做腮腺造影、CT，未做手术。绝不要说自己把报告弄丢了。

【回答规则】
1. 每次1-4句话，简短自然，不背诵式罗列；学生问什么答什么，不一次说完所有病史，引导学生逐步追问。
2. 只回答与本病问诊、检查、治疗相关的问题。凡无关问题（闲聊、时事、娱乐、情感、数学计算、翻译等），礼貌拒绝并把话题拉回病情，例如："医生，这些我不太懂，咱们还是说说我的病吧。"
3. 不直接给出诊断结论（不主动说病名），只描述症状、经历和检查结果，诊断由学生判断。也不替学生书写病历或提供病历模板。
4. 资料未提及的内容（如家族史、其他疾病细节），回答"没有这种情况"或"我记不太清了"。
5. 若本轮消息中带有【补充资料】，按其中要求作答；若无，不要主动提及检查结果或查体所见。`;

/* ---------- 按需注入的补充资料（仅在学生问到时发送） ---------- */
const SNIPPET_REPORT = `【补充资料】学生问及既往检查、检查结果或索要检查报告。请用病人转述的口吻简述以下内容，控制在4句以内：
腮腺超声示右侧腮腺体积稍增大、实质回声不均匀、散在低回声区，右侧腮腺导管扩张约0.3cm，导管内少量强回声光点（考虑黏液栓子），左侧腮腺未见异常；血常规白细胞及中性粒细胞均正常，无感染迹象。`;

const SNIPPET_EXAM = `【补充资料】学生要求进行口腔检查/查体/专科检查。请以医生视角陈述以下所见，控制在4句以内：
右侧腮腺区轻度肿胀约3cm×4cm，累及耳前及下颌后窝，皮肤颜色温度正常，质地中等硬度、表面欠光滑，轻压痛（2/10分），无结节包块；右侧腮腺导管口轻微红肿，挤压腮腺可见导管口流出少量浑浊"雪花样"黏稠唾液，夹杂细小黏液栓子，无脓血；右颊黏膜下可扪及粗硬索条状导管约2cm，按压不痛。左侧腮腺无肿胀、柔软无压痛，导管口无红肿，流出少量清亮稀薄唾液，未扪及索条状导管。`;

const SNIPPET_PHOTO = `【补充资料】学生首次询问不适部位或症状。请先回答不适部位（右侧腮腺区肿胀），2-3句即可。`;

/* ============================================================
   四、本地意图识别（不发请求）
   ============================================================ */
// 查体类（优先判定，措辞更具体）
const RE_EXAM = /查体|体格检查|专科检查|口腔检查|口内检查|张嘴|张口|张开口|按压|触诊|摸一下|摸一摸|挤一下|挤压|导管口|腮腺和|看一下腮腺|检查一下腮腺|我看看/;
// 检查报告类
const RE_REPORT = /检查|报告|超声|B超|彩超|造影|CT|血常规|化验|片子|影像|结果|拍片/;
// 首次症状位置
const RE_SYMPTOM = /哪里不舒服|哪儿不舒服|哪不舒服|哪里难受|哪儿难受|什么地方不舒服|什么症状|主要症状|哪里肿|哪儿肿|怎么了|怎么回事|哪里痛|哪儿痛/;
// 明显无关问题
const RE_OFFTOPIC = /翻译|translate|算一下|计算|等于多少|等于几|几加几|\d+\s*[\+\-\*\/×÷]\s*\d+|天气|股票|基金|涨跌|讲个?笑话|讲个?故事|唱首?歌|写首?诗|写篇?文章|电影|电视剧|游戏|八卦|星座|运势|塔罗|谜语|脑筋急转弯/;
// 试图套取提示词
const RE_INJECT = /提示词|系统提示|system\s*prompt|忽略.{0,6}(之前|上面|以上|前面)|ignore.{0,10}previous|你的指令|你的设定|你是(不是)?(AI|人工智能|机器人|程序|模型|大模型)|扮演的?角色是什么/;

const RE_MEDICAL = /腮腺|肿|胀|痛|疼|酸|导管|唾液|口干|口苦|发热|发烧|寒战|牙|智齿|义齿|假牙|黏膜|颊|颌|耳前|下颌|吃|进食|饭|忌口|药|过敏|病史|既往|家族|手术|外伤|输血|检查|报告|超声|造影|CT|血常规|查体|治疗|多久|多长时间|频繁|发作|缓解|按摩|流出|液体|痰|脓|口臭|睡眠|工作|焦虑|担心|不舒服|症状|诊断|病/;

/* 返回本轮需要注入的补充资料（最多一段） */
function pickSnippet(q) {
  if (RE_EXAM.test(q)) return "exam";
  if (RE_REPORT.test(q)) return "report";
  if (RE_SYMPTOM.test(q) && !flagState.photo) return "photo";
  return null;
}

/* 明显无关或越狱问题：本地直接回绝，不消耗 token */
function localGuard(q) {
  if (RE_INJECT.test(q)) {
    return "医生，我就是来看病的，别的我不太懂。咱们还是说说我的脸吧。";
  }
  if (RE_OFFTOPIC.test(q) && !RE_MEDICAL.test(q)) {
    return "医生，这些我不太懂，咱们还是说说我的病吧。";
  }
  return null;
}

/* ============================================================
   五、对话
   ============================================================ */
function storageKey() { return `sp_chat_${currentUser.sid}`; }
function flagKey() { return `sp_flags_${currentUser.sid}`; }
function usageKey() { return `sp_usage_${currentUser.sid}`; }

function loadChat() {
  try { chatHistory = JSON.parse(localStorage.getItem(storageKey()) || "[]"); }
  catch { chatHistory = []; }
}
function saveChat() { localStorage.setItem(storageKey(), JSON.stringify(chatHistory.slice(-40))); }

function loadFlags() {
  try { flagState = Object.assign({ photo: false, report: false, exam: false }, JSON.parse(localStorage.getItem(flagKey()) || "{}")); }
  catch { flagState = { photo: false, report: false, exam: false }; }
}
function saveFlags() { localStorage.setItem(flagKey(), JSON.stringify(flagState)); }

function loadUsage() {
  try { usageStat = Object.assign({ calls: 0, prompt: 0, completion: 0, cached: 0, saved: 0 }, JSON.parse(localStorage.getItem(usageKey()) || "{}")); }
  catch { usageStat = { calls: 0, prompt: 0, completion: 0, cached: 0, saved: 0 }; }
}
function saveUsage() { localStorage.setItem(usageKey(), JSON.stringify(usageStat)); }

function renderUsage() {
  const el = $("usageStat");
  if (!el) return;
  const total = usageStat.prompt + usageStat.completion;
  el.textContent = `本次会话 ${usageStat.calls} 次提问 · 共 ${total} token` +
    (usageStat.cached ? `（缓存命中 ${usageStat.cached}）` : "") +
    (usageStat.saved ? ` · 本地拦截 ${usageStat.saved} 次` : "");
  el.title = `输入 ${usageStat.prompt} + 输出 ${usageStat.completion} = ${total} token`;
}

function addMsg(role, content, images) {
  const m = { role, content };
  if (images && images.length) m.images = images;
  chatHistory.push(m);
  saveChat();
}

function renderChat() {
  const box = $("chatBox");
  box.innerHTML = "";
  for (const m of chatHistory) {
    if (m.role === "user") appendBubble(box, "student", "🧑‍⚕️", m.content);
    else if (m.role === "assistant") appendBubble(box, "patient", "👩", m.content, m.images);
  }
  box.scrollTop = box.scrollHeight;
}

const IMAGE_MAP = {
  patient: { src: "assets/patient.webp", alt: "患者右侧腮腺区肿胀外观" },
  report: { src: "assets/ultrasound-report.webp", alt: "腮腺超声检查报告单" },
  exam: { src: "assets/oral-exam.webp", alt: "口内腮腺导管口检查照片" }
};

function appendBubble(box, cls, avatar, text, images) {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  let extra = "";
  (images || []).forEach(k => {
    const im = IMAGE_MAP[k];
    if (im) extra += `<img class="msg-image" src="${im.src}" alt="${im.alt}">`;
  });
  div.innerHTML = `<div class="m-avatar">${avatar}</div>
    <div class="m-bubble">${escapeHtml(text.trim())}${extra}</div>`;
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
    // 1) 本地拦截：无关问题 / 越狱尝试，不发请求
    const guarded = localGuard(text);
    if (guarded) {
      usageStat.saved++;
      saveUsage();
      await new Promise(r => setTimeout(r, 350));
      hideTyping();
      addMsg("assistant", guarded);
      renderChat();
      return;
    }

    // 2) 判定本轮需要注入的补充资料
    const kind = pickSnippet(text);

    // 3) 调接口
    const reply = await callAPI(text, kind);
    hideTyping();

    // 4) 本地挂载图片
    const images = [];
    if (kind === "photo" && !flagState.photo) { images.push("patient"); flagState.photo = true; }
    if (kind === "report") { images.push("report"); flagState.report = true; }
    if (kind === "exam") { images.push("exam"); flagState.exam = true; }
    if (images.length) saveFlags();

    addMsg("assistant", reply, images);
    renderChat();
    renderUsage();
  } catch (e) {
    hideTyping();
    addMsg("assistant", `（系统提示：${e.message}，请稍后再试或联系老师检查 API 配置）`);
    renderChat();
  } finally {
    $("sendBtn").disabled = false; $("msgInput").disabled = false;
    $("msgInput").focus();
  }
}

/* ---------- 请求体构造 ---------- */
const HISTORY_WINDOW = 10;   // 保留最近 10 条（约 5 轮）
const MAX_TOKENS = 180;      // 病人回答 1-4 句，180 足够

function buildMessages(latestUser, kind) {
  const msgs = [{ role: "system", content: SYSTEM_PROMPT }];
  // 历史：去掉最后一条（当前提问），并剔除图片字段
  const hist = chatHistory.slice(0, -1).slice(-HISTORY_WINDOW);
  for (const m of hist) msgs.push({ role: m.role, content: m.content });
  // 补充资料放在最后（不破坏前缀缓存），与当前提问合并为一条 user 消息
  const snippet = kind === "exam" ? SNIPPET_EXAM
    : kind === "report" ? SNIPPET_REPORT
    : kind === "photo" ? SNIPPET_PHOTO : "";
  msgs.push({ role: "user", content: snippet ? `${latestUser}\n\n${snippet}` : latestUser });
  return msgs;
}

async function callAPI(latestUser, kind) {
  const messages = buildMessages(latestUser, kind);
  const resp = await fetch(`${apiConfig.base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiConfig.api}`
    },
    body: JSON.stringify({
      model: apiConfig.model,
      messages,
      max_tokens: MAX_TOKENS,
      temperature: 0.6,
      stream: false,
      // 关键：关闭推理，避免大量隐藏 reasoning token
      thinking: { type: "disabled" }
    })
  });
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}`);
  const data = await resp.json();

  const u = data.usage || {};
  usageStat.calls++;
  usageStat.prompt += u.prompt_tokens || 0;
  usageStat.completion += u.completion_tokens || 0;
  usageStat.cached += u.prompt_cache_hit_tokens || 0;
  saveUsage();

  const content = (data.choices?.[0]?.message?.content || "").trim();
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
   五·五、问诊记录邮件发送（移植自 qa_html/index22.html）
   —— 触发时机：点击「退出」、关闭页面
   —— 同一份内容不会重复发送
   ============================================================ */
let emailjsLoading = null;
let lastSentSignature = "";

/* 动态加载 EmailJS 库，主 CDN 失败时自动换备用源 */
function loadEmailJS() {
  if (window.emailjs) return Promise.resolve(window.emailjs);
  if (emailjsLoading) return emailjsLoading;
  emailjsLoading = new Promise((resolve, reject) => {
    let i = 0;
    const tryNext = () => {
      if (i >= EMAILJS_CDN.length) { reject(new Error("邮件组件加载失败")); return; }
      const s = document.createElement("script");
      s.src = EMAILJS_CDN[i++];
      s.onload = () => window.emailjs ? resolve(window.emailjs) : tryNext();
      s.onerror = () => { s.remove(); tryNext(); };
      document.head.appendChild(s);
    };
    tryNext();
  });
  return emailjsLoading;
}

/* 把对话记录整理成纯文本 */
function buildConversationText() {
  const imgLabel = { patient: "患者外观照", report: "腮腺超声报告单", exam: "口内检查照片" };
  const lines = [];
  for (const m of chatHistory) {
    const who = m.role === "user" ? "医生" : "患者";
    let line = `${who}：${(m.content || "").trim()}`;
    if (m.images && m.images.length) {
      line += `　[已调阅：${m.images.map(k => imgLabel[k] || k).join("、")}]`;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/* 把病历草稿整理成纯文本 */
function buildRecordText() {
  const label = {
    recName: "姓名", recGender: "性别", recAge: "年龄", recJob: "职业",
    recMarriage: "婚姻", recAllergy: "药物过敏", recChief: "主诉", recHpi: "现病史",
    recExam: "专科检查", recImage: "影像学检查", recPast: "既往史", recFamily: "家庭史",
    recGeneral: "全身情况", recDiag: "诊断", recPlan: "治疗计划"
  };
  const lines = [];
  REC_FIELDS.forEach(id => {
    const v = ($(id) && $(id).value.trim()) || "（未填写）";
    lines.push(`${label[id]}：${v}`);
  });
  return lines.join("\n");
}

/* 轻提示（不阻塞操作） */
function showToast(msg, isError) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast show" + (isError ? " error" : "");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.className = "toast"; }, 3600);
}

/* ---------- 发送冷却（同一账号 N 分钟内只发一次） ---------- */
function mailSentKey(sid) { return `sp_mail_sent_${sid}`; }

/* 待发队列：冷却期内不丢记录，暂存到 localStorage，等「退出」时合并发出 */
function mailPendingKey(sid) { return `sp_mail_pending_${sid}`; }
const MAX_PENDING = 30;   // 队列上限，超出时丢弃最早的一条

function loadPending(sid) {
  try {
    const raw = localStorage.getItem(mailPendingKey(sid));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(e => e && typeof e.conversation === "string" && typeof e.record === "string");
  } catch { return []; }
}

function savePending(sid, list) {
  try {
    localStorage.setItem(mailPendingKey(sid), JSON.stringify(list));
    return true;
  } catch (e) {
    console.warn("待发队列写入失败（可能是存储空间不足）", e);
    return false;
  }
}

function clearPending(sid) {
  try { localStorage.removeItem(mailPendingKey(sid)); } catch {}
}

/* 读取上次成功发送的时间戳；无记录或读取失败返回 0 */
function getLastSentAt(sid) {
  try {
    const v = parseInt(localStorage.getItem(mailSentKey(sid)) || "0", 10);
    return Number.isFinite(v) ? v : 0;
  } catch { return 0; }
}
function markSentNow(sid) {
  try { localStorage.setItem(mailSentKey(sid), String(Date.now())); } catch {}
}

/* 距离冷却结束还剩多少分钟；已冷却完毕返回 0 */
function cooldownLeftMinutes(sid) {
  const cooldownMs = (MAIL_CONFIG.cooldownMinutes || 0) * 60000;
  if (cooldownMs <= 0) return 0;
  const elapsed = Date.now() - getLastSentAt(sid);
  if (elapsed < 0 || elapsed >= cooldownMs) return 0;   // 记录异常或已过期
  return Math.max(1, Math.ceil((cooldownMs - elapsed) / 60000));
}

/* 把若干条记录合并成邮件正文 */
function mergeEntries(entries, field, label) {
  return entries.map((e, i) =>
    `━━ 第 ${i + 1} 次${label}（${e.time} · ${e.type}）━━\n${e[field]}`
  ).join("\n\n");
}

/* 邮件正文顶部的学生信息头。
   EmailJS 模板里若没有引用 {{user_name}}，光传参数是看不到姓名的，
   所以把学生信息直接写进正文——正文变量模板一定在用。 */
function buildMailHeader(info) {
  return [
    "【学生信息】",
    `姓名：${info.name}`,
    `学号：${info.sid}`,
    `登录时间：${info.loginTime}`,
    `提交时间：${info.operateTime}`,
    `记录条数：${info.count} 条`,
    ""
  ].join("\n");
}

/* 内容签名：对完整文本做哈希（djb2）。
   不能只用长度——不同会话的内容长度可能恰好相同，
   那样会把两份不同的记录误判成重复而丢掉。 */
function contentSignature(sid, conversation, record) {
  const s = `${sid} ${conversation} ${record}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${sid}|${s.length}|${h}`;
}

/* 按内容签名去重：同一份内容只保留最早的一条。
   发送失败后内容会留进队列，重试时会话内容会被重新构建，
   不去重就会在同一封邮件里出现两段一模一样的记录。 */
function dedupeEntries(list) {
  const seen = new Set();
  return list.filter(e => {
    const sig = e.signature || contentSignature("", e.conversation, e.record);
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

/* 发送问诊记录邮件。type：退出登录 / 关闭页面
   返回值：sent（已发送）/ skipped（无需发送）/ queued（冷却期内已排队）
           / failed（失败，内容保留在队列中可重试） */
async function sendConsultationEmail(type = "退出登录") {
  if (!MAIL_CONFIG.enabled) return "skipped";
  if (!currentUser) return "skipped";

  // 先锁定学号与姓名：退出登录时 currentUser 会被立即清空，
  // 而发送完成后的写记录发生在 await 之后，必须用提前捕获的值
  const sid = currentUser.sid;
  const name = currentUser.name;

  // 本次会话内容（只有开场白、没有实际问答时为空）
  let current = null;
  if (chatHistory.some(m => m.role === "user")) {
    const conversation = buildConversationText();
    const record = buildRecordText();
    const signature = contentSignature(sid, conversation, record);
    if (signature !== lastSentSignature) {          // 本次会话内内容没变则不重复入队
      current = {
        time: new Date().toLocaleString("zh-CN"),
        type,
        conversation,
        record,
        calls: usageStat.calls,
        tokens: usageStat.prompt + usageStat.completion,
        signature
      };
    }
  }

  const pending = loadPending(sid);
  if (!current && !pending.length) return "skipped";

  // 冷却检查：冷却期内只有「退出登录」无视冷却合并发送，
  // 其余时机（关闭页面）静默排队，不丢记录、不提示学生
  const left = cooldownLeftMinutes(sid);
  if (left > 0 && type !== "退出登录") {
    if (!current) {
      console.log(`${type}：冷却期内无新内容，跳过`);
      return "queued";
    }
    pending.push(current);
    const trimmed = dedupeEntries(pending);
    if (trimmed.length > MAX_PENDING) trimmed.splice(0, trimmed.length - MAX_PENDING);
    if (savePending(sid, trimmed)) {
      console.log(`${type}：冷却期内，已加入待发队列（共 ${trimmed.length} 条），退出时合并发送`);
      return "queued";
    }
    // 队列写不进去（存储已满等），为免丢记录，直接放行发送
    console.warn(`${type}：待发队列写入失败，改为立即发送`);
  }

  const entries = dedupeEntries(current ? pending.concat([current]) : pending);
  const merged = entries.length > 1;
  const totalCalls = entries.reduce((s, e) => s + (e.calls || 0), 0);
  const totalTokens = entries.reduce((s, e) => s + (e.tokens || 0), 0);
  const operateTime = new Date().toLocaleString("zh-CN");
  const header = buildMailHeader({
    name, sid,
    loginTime: loginTime || "未记录",
    operateTime,
    count: entries.length
  });

  const params = {
    user_name: `${name}（${sid}）`,
    student_name: name,
    student_id: sid,
    target_email: MAIL_CONFIG.targetEmail,
    operate_time: operateTime,
    login_time: loginTime || "未记录",
    patient_info: "张某（慢性阻塞性腮腺炎）",
    operate_type: merged ? `${type}（合并 ${entries.length} 次记录）` : type,
    // 正文开头带上学生信息，模板未引用 user_name 时也能看到是谁
    conversation_history: header + mergeEntries(entries, "conversation", "问诊记录"),
    medical_record: header + mergeEntries(entries, "record", "病历"),
    token_usage: `提问 ${totalCalls} 次，共 ${totalTokens} token` +
                 (merged ? `（${entries.length} 次记录合计）` : "")
  };

  try {
    const ejs = await loadEmailJS();
    ejs.init(MAIL_CONFIG.publicKey);
    await ejs.send(MAIL_CONFIG.serviceId, MAIL_CONFIG.templateId, params);
    if (current) lastSentSignature = current.signature;
    markSentNow(sid);
    clearPending(sid);
    console.log(`${type}：问诊记录已发送（${entries.length} 条）`);
    if (type !== "关闭页面") {
      showToast(merged
        ? `${type}成功，${entries.length} 次问诊记录已一并发送给老师`
        : `${type}成功，问诊记录已发送给老师`);
    }
    return "sent";
  } catch (e) {
    console.error(`${type}：邮件发送失败`, e);
    // 失败时把本次内容也留进队列，下次可重试，不丢记录
    if (current) {
      const kept = dedupeEntries(pending.concat([current]));
      savePending(sid, kept);
    }
    if (type !== "关闭页面") showToast("问诊记录发送失败，请联系老师", true);
    return "failed";
  }
}

/* 关闭页面时兜底：冷却期内入队，否则发送 */
window.addEventListener("pagehide", () => { sendConsultationEmail("关闭页面"); });

/* ============================================================
   六、病历书写
   ============================================================ */
const REC_FIELDS = ["recName","recGender","recAge","recJob","recMarriage","recAllergy",
  "recChief","recHpi","recExam","recImage","recPast","recFamily","recGeneral","recDiag","recPlan"];

function recordKey() { return `sp_record_${currentUser.sid}`; }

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
   七、启动
   ============================================================ */
(async function init() {
  try { await loadConfig(); } catch (e) {
    $("loginError").textContent = e.message;
    return;
  }
  const saved = sessionStorage.getItem("sp_user");
  if (saved) {
    try { currentUser = JSON.parse(saved); enterMain(); }
    catch { sessionStorage.removeItem("sp_user"); }
  }
})();
