# 数字化标准化病人 · 慢性阻塞性腮腺炎问诊实训系统（v3 低 token 版）

面向口腔医学学生的在线问诊实训网页：学生登录后与"标准化病人"对话问诊，可查看检查报告图片，并在问诊后书写、下载病历。

v3 相对 v2 的改动：**更换 API 密钥**、**大幅降低 token 消耗**（实测同场景节省约 50%）、**新增问诊记录邮件功能**。v2 可继续保留作对照。

## 功能

- **登录验证**：用户名＝姓名，密码＝学号（34 个账号，含教师账号 李殿奇 / 102561）
- **AI 问诊对话**：病人按预设病情资料作答，只回答与疾病诊疗相关的问题
- **检查资料输出**：问到辅助检查（超声／血常规等）时显示检查报告单图片；要求查体时显示专科检查照片；首次问"哪里不舒服"时显示患者外观照
- **病历书写**：患者基本信息自动填入（过敏史留空待问诊完善），自动保存草稿，可下载 .txt
- **token 用量统计**：输入框下方实时显示本次会话的调用次数与 token 消耗（含缓存命中数、本地拦截次数）
- **问诊记录邮件**：点击「退出」（或直接关闭页面）时，自动把完整问诊对话 + 病历草稿 + token 用量发送到老师邮箱（EmailJS，移植自 `qa_html/index22.html`）

## 问诊记录邮件功能

学生点击右上角 **「退出」**（或直接关闭页面）时，问诊记录会自动发到 `ldq229@163.com`。

同一账号 1 小时内反复登录提交时，冷却期内的记录不会丢——它们会暂存起来，等学生点「退出」时合并成一封邮件一起发出。

**邮件内容**：
- 学生姓名与学号、操作时间、登录时间
- 完整问诊对话（医生／患者逐句，并标注学生调阅过哪些图片资料）
- 病历草稿全文（主诉、现病史、专科检查、诊断、治疗计划等 15 项）
- 该生本次会话的 token 消耗

**触发规则**：
- 学生没有提过任何问题时不会发邮件
- 内容没有变化时不会重复发送
- **同一账号 1 小时内只发一次**：首次发送成功后进入冷却期。冷却记录存在浏览器 localStorage，跨刷新、跨重新登录均生效
- **冷却期内不丢记录**：期间直接关页面，记录会静默存入待发队列（不向学生显示任何提示，仅浏览器控制台留痕）
- **点「退出」时合并发送**：退出无视冷却，把本次会话 + 队列里所有积压记录合并成**一封**邮件发出，并清空队列。邮件正文按「第 1 次 / 第 2 次 …」分段标注，token 用量为各次合计
- 发送失败不计入冷却，内容会留在队列里，学生下次触发时自动重试
- 发送失败时页面底部会有红色提示，不影响学生继续操作

**冷却与队列说明**：

| 存储键 | 作用 |
|---|---|
| `sp_mail_sent_<学号>` | 上次成功发送的时间戳，用于计算冷却 |
| `sp_mail_pending_<学号>` | 冷却期内积压的待发记录（最多 30 条，超出丢弃最早一条） |

- 冷却按学号区分，不同学生互不影响
- 记录保存在学生自己浏览器的 localStorage，所以换浏览器或换电脑登录不受限制
- 队列里的记录按内容哈希去重：发送失败后重试不会在邮件里出现重复段落

如需提前解除某学生的冷却、或清空其积压队列，让该学生在浏览器控制台执行：

```js
localStorage.removeItem("sp_mail_sent_学号");      // 解除冷却
localStorage.removeItem("sp_mail_pending_学号");   // 清空待发队列
```

**配置**：都在 `js/app.js` 顶部的 `MAIL_CONFIG`：

```js
const MAIL_CONFIG = {
  enabled: true,                          // 设为 false 可整体关闭
  publicKey: "ULE5P-Qr6l5z2JS6I",          // EmailJS Public Key
  serviceId: "service_ytegvpa",           // EmailJS Service ID
  templateId: "template_2uk5olr",         // EmailJS Template ID
  targetEmail: "ldq229@163.com",          // 收件邮箱
  cooldownMinutes: 60                     // 同一账号的发送冷却时间（分钟），设 0 关闭冷却
};
```

EmailJS 库按需动态加载，`jsdelivr` 被拦截时自动切换到 `unpkg` 备用源。

**邮件模板变量**（EmailJS 后台 `template_2uk5olr`）：

| 变量 | 内容 | 状态 |
|---|---|---|
| `user_name` | 姓名（学号） | 旧版已有 |
| `target_email` | 收件邮箱 | 旧版已有 |
| `operate_time` | 提交时间 | 旧版已有 |
| `login_time` | 登录时间 | 旧版已有 |
| `patient_info` | 患者信息 | 旧版已有 |
| `operate_type` | 操作类型（合并时带条数） | 旧版已有 |
| `conversation_history` | 问诊对话（**开头含学生信息块**） | 旧版已有 |
| `medical_record` | 病历全文 | **需在模板中加 `{{medical_record}}`** |
| `token_usage` | token 用量合计 | **需在模板中加 `{{token_usage}}`** |
| `student_name` / `student_id` | 姓名 / 学号（单独拆开） | 可选，加 `{{student_name}}`、`{{student_id}}` |

**关于姓名显示**：如果邮件里看不到学生姓名，说明模板正文没有写 `{{user_name}}`。两种解决办法——在模板里加上 `{{user_name}}`；或者什么都不改：代码已经把姓名、学号写进 `conversation_history` 正文开头的「学生信息」块，只要模板引用了对话记录就能看到。

`medical_record` 和 `token_usage` 不加的话邮件照常能收到，只是没有病历全文和 token 用量这两段。

## token 优化说明

| 优化项 | v2 | v3 | 说明 |
|---|---|---|---|
| 推理模式 | 默认开启（effort=high） | `thinking: {type:"disabled"}` | **最大头**。deepseek-flash 是推理模型，默认会产生大量隐藏推理 token。实测单轮 96 → 23 token |
| 系统提示词 | 1852 字符，全量常驻 | 1026 字符常驻 + 按需片段 | 辅助检查结果（147 字）、专科检查所见（230 字）改为只在学生问到时才随该轮请求注入 |
| 图片触发 | 模型输出 `[患者照片]` 等标记 | 本地关键词识别直接挂载 | 省输出 token，且不再有标记漏出/重复的问题 |
| 无关问题 | 每次都发请求 | 本地正则拦截，0 token | 闲聊、天气、笑话、翻译、算术等直接本地回绝 |
| 越狱尝试 | 交给模型处理 | 本地拦截 | 询问提示词、"你是AI吗"、"忽略之前指令"等 |
| 历史窗口 | 最近 20 条 | 最近 10 条 | 约 5 轮对话，足够保持上下文 |
| max_tokens | 800 | 180 | 病人回答限定 1-4 句，180 绰绰有余（实测最长 39 token） |
| 提示词缓存 | 有，但提示词过长 | 静态提示词置于首位 | 实测每轮命中 512–640 token，未命中仅 150–240 |

**实测对比**（同一 API、同样 10 轮问诊）：
- v2：16766 token
- v3：8472 token
- **节省 49.5%**

如需进一步压低，可调 `js/app.js` 顶部的 `HISTORY_WINDOW`（当前 10）和 `MAX_TOKENS`（当前 180）。不建议低于 6 条历史，否则病人可能忘记前面对话。

## 文件结构

```
index.html            主页面（登录 + 问诊 + 病历）
css/style.css         样式
js/app.js             逻辑（病人人设和病情资料在其中的 SYSTEM_PROMPT 里）
js/accounts.js        ★ 配置数据（名单 + API，Base64 编码，非明文）
assets/patient.webp        患者右侧腮腺区肿胀外观照（首次问"哪里不舒服"时显示）
assets/ultrasound-report.webp  腮腺超声检查报告单（问既往检查时显示）
assets/oral-exam.webp         口内腮腺导管口检查照片（查体时显示，已做左右镜像）
```

## 本地运行

直接双击 `index.html` 即可（纯静态页，无需构建）。如需本地服务器：

```bash
python -m http.server 8000
# 浏览器访问 http://localhost:8000
```

## 部署到 GitHub Pages

1. 在 GitHub 新建仓库（如 `sp-parotitis-web`）：
   ```bash
   git init
   git add .
   git commit -m "init"
   git branch -M main
   git remote add origin https://github.com/<用户名>/sp-parotitis-web.git
   git push -u origin main
   ```
2. 仓库 **Settings → Pages**：Source 选 `main` 分支、`/ (root)`，保存。
3. 几分钟后通过 `https://<用户名>.github.io/sp-parotitis-web/` 访问。

## 如何修改学生名单或 API

`js/accounts.js` 里的 `SP_DATA.b64` 是 JSON 的 Base64 编码，结构为：

```json
{
  "accounts": [{"name": "姓名", "sid": "学号"}, ...],
  "api": {"api": "sk-xxx", "base": "https://api.deepseek.com", "model": "deepseek-flash"}
}
```

修改后重新 Base64 编码写回即可。也可以沿用 v2 的 `make_accounts.py`（从 `accounts.xlsx` 生成），流程不变。

可用模型（该密钥实测）：`deepseek-flash`（DeepSeek-V4.1-Flash）、`deepseek-v4-pro`。

## 安全说明

- 静态网页没有后端，`js/accounts.js` 虽不是明文，但技术上仍可被解码还原，API 密钥也会在浏览器网络请求中暴露。这只能防止"随手打开就能看懂"，无法防住有意分析的人。如需真正保密，必须增加后端服务或改用私密发布。
- 建议定期更换 API 密钥；请勿使用重要账户的密钥。
- 想更换病例时，修改 `js/app.js` 中的 `SYSTEM_PROMPT`（病情资料部分）、对应的 `SNIPPET_*` 按需片段，并替换 `assets/` 里的图片即可。
