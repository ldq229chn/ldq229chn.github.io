# 数字化标准化病人 · 慢性阻塞性腮腺炎问诊实训系统

面向口腔医学学生的在线问诊实训网页：学生登录后与“标准化病人”对话问诊，可查看检查报告图片，并在问诊后书写、下载病历。

## 功能

- **登录验证**：用户名＝姓名，密码＝学号
- **AI 问诊对话**：病人按预设病情资料作答，只回答与疾病诊疗相关的问题
- **语音交互**：🎤 语音输入（说话自动转文字并发送）；🔊 病人回答语音朗读（可开关）。
  - 语音朗读使用系统本地语音，任何浏览器均可。
  - 语音输入依赖浏览器在线识别服务：**国内网络下 Chrome 的识别服务不可用**（报 network 错误），推荐学生使用 **Microsoft Edge**（微软语音服务国内可用）；识别不可用时网页会提示，可直接打字，功能不受影响。
- **检查资料输出**：问到辅助检查（超声／血常规等）时输出检查报告单图片；要求查体时输出专科检查照片
- **病历书写**：患者基本信息自动填入（过敏史留空待问诊完善），自动保存草稿，可下载 .txt

## 文件结构

```
index.html            主页面（登录 + 问诊 + 病历）
css/style.css         样式
js/app.js             逻辑（病人人设和病情资料在其中的系统提示词里）
js/accounts.js        ★ 配置数据（名单 + API，Base64 编码，非明文）
assets/patient.webp        患者右侧腮腺区肿胀外观照（问“哪里不舒服”时显示）
assets/ultrasound-report.webp  腮腺超声检查报告单（问之前做过的检查时显示）
assets/oral-exam.webp         口内腮腺导管口检查照片（查体时显示，已做左右镜像）
```

以下文件只在本地保留，**不上传 GitHub**（已在 `.gitignore` 中忽略）：

```
accounts.xlsx         ★ 原始配置：学生名单 + API（可编辑）
make_accounts.py      转换脚本：accounts.xlsx → js/accounts.js
```

## 如何修改学生名单或 API

1. 用 Excel 编辑本地的 `accounts.xlsx`：
   - **学生名单表**（第一个工作表）：保持“姓名（用户名）”“学号（密码）”两列，直接增删行。
   - **API 工作表**：`参数 | 值` 两列，三项必填：`API`（密钥）、`BaseURL`（接口地址）、`Model`（模型名）。
2. 在本目录运行：`python make_accounts.py`
3. 上传更新后的 `js/accounts.js` 到 GitHub 即可，代码无需改动。

## 本地运行

```bash
npm install
npm run dev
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
   `.gitignore` 已排除 `accounts.xlsx` 和 `make_accounts.py`，原始名单不会进入仓库。
2. 仓库 **Settings → Pages**：Source 选 `main` 分支、`/ (root)`，保存。
3. 几分钟后通过 `https://<用户名>.github.io/sp-parotitis-web/` 访问。

## 安全说明

- 静态网页没有后端，`js/accounts.js` 虽不是明文、GitHub 上也没有原始 Excel，但技术上仍可被解码还原，API 密钥也会在浏览器网络请求中暴露。这只能防止“随手打开就能看懂”，无法防住有意分析的人。如需真正保密，必须增加后端服务或改用私密发布。
- 建议定期更换 API 密钥；请勿使用重要账户的密钥。
- 想更换病例时，修改 `js/app.js` 中的 `SYSTEM_PROMPT`（病情资料部分）并替换 `assets/` 里的图片即可。
