# NANI Note（个人极简闪念笔记 & 选题灵感库）

类似 flomo 的移动端优先（Mobile-First）PWA 闪念笔记与选题灵感库：零摩擦文字/语音录入、Gemini AI 自动转写润色与打标、语义联想检索，以及 Google Drive (`NANI_Note_Data`) 直连同步，数据结构严格对齐桌面端 `NANI_flow`。

## 快速启动

```bash
npm install
npm run dev
```

打开浏览器访问 `http://localhost:5173`。生产构建：

```bash
npm run build
npm run preview
```

## 添加到 iPhone 主屏幕（PWA）

1. 将构建后的 `dist/` 部署到任意 HTTPS 站点（如 Vercel / Cloudflare Pages / Netlify）。
2. 在 iPhone Safari 中打开链接，点击底部 **分享** → **添加到主屏幕**，即可全屏运行并自动适配刘海屏与底部安全区（`env(safe-area-inset-top/bottom)`）。

## 配置说明

点击右上角 **设置** 图标完成以下配置（全部凭证仅保存在本地浏览器）：

1. **Gemini AI**
   - 填写你的 `Gemini API Key`（默认模型 `gemini-2.5-flash`，向量模型 `gemini-embedding-001`）。
   - 开启后支持：多模态语音直转写+去口水话润色、自动对齐历史标签库打标、自动识别拍摄选题并提炼 `hook_idea` / `video_angle`、语义联想搜、AI 复盘助手。
2. **Google Drive 同步 (`NANI_Note_Data`)**
   - **Service Account JSON**：上传或粘贴 Google Service Account 凭证 JSON（浏览器端通过 Web Crypto API 进行 RS256 JWT 签名直连 Drive REST API v3）。建议在个人云盘创建 `NANI_Note_Data` 文件夹并共享编辑权限给服务账号 `client_email`（或填写该文件夹 ID）。
   - **Google OAuth 2.0**：填写 Web OAuth Client ID 一键授权，或粘贴 Access Token。
   - 自动维护以下目录结构：
     ```text
     NANI_Note_Data/
     ├── notes_index.json              # 全量笔记标准 JSON 数组（供 NANI_flow 读取）
     ├── audio/YYYY-MM/note_xxx.m4a    # 语音原始录音
     └── backups/notes_backup_*.json   # 距上次备份超 24 小时自动生成快照
     ```
