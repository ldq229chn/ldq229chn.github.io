# 数字化标准化病人 · 慢性阻塞性腮腺炎问诊实训系统（v3 低 token 版）

面向口腔医学学生的在线问诊实训网页：学生登录后与"标准化病人"对话问诊，可查看检查报告图片，并在问诊后书写、下载病历。

v3 相对 v2 的改动：**更换 API 密钥**、**大幅降低 token 消耗**（实测同场景节省约 50%）。功能与界面完全一致，v2 可继续保留作对照。

## 功能

- **登录验证**：用户名＝姓名，密码＝学号（34 个账号，含教师账号 李殿奇 / 102561）
- **AI 问诊对话**：病人按预设病情资料作答，只回答与疾病诊疗相关的问题
- **检查资料输出**：问到辅助检查（超声／血常规等）时显示检查报告单图片；要求查体时显示专科检查照片；首次问"哪里不舒服"时显示患者外观照
- **病历书写**：患者基本信息自动填入（过敏史留空待问诊完善），自动保存草稿，可下载 .txt
- **token 用量统计**：输入框下方实时显示本次会话的调用次数与 token 消耗（含缓存命中数、本地拦截次数）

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
