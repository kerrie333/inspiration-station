# 部署指南 - Inspiration Station (Bilibili Beats)

## 🚀 快速部署到 Render.com（推荐）

### 第一步：推送代码到 GitHub

#### 方法 A - 使用个人访问令牌（推荐）
```bash
cd /Users/kerriewang/WorkBuddy/2026-06-11-19-17-59/bilibili-beats

# 使用你的 GitHub token 推送
git push https://ghp_你的新Token@github.com/kerriewang/inspiration-station.git main

# 或者配置 credential helper 后直接推送
git push origin main
```

#### 方法 B - 使用 SSH（如果已配置）
```bash
# 修改远程 URL 为 SSH
git remote set-url origin git@github.com:kerriewang/inspiration-station.git
git push origin main
```

#### 方法 C - 使用 Gitee（国内推荐）
```bash
# 1. 在 Gitee 创建仓库：https://gitee.com/projects/new
# 2. 推送代码
git push -u gitee main
```

### 第二步：部署到 Render.com

1. **注册/登录** [Render.com](https://render.com)（支持 GitHub/Google 登录）

2. **创建新 Web Service**
   - 点击 "New +" → "Web Service"
   - 连接 GitHub 仓库：`kerriewang/inspiration-station`
   - 如果没有看到仓库，点击 "Configure account" 授权访问

3. **配置部署选项**
   ```
   Name: inspiration-station
   Environment: Python 3
   Build Command: pip install -r requirements.txt
   Start Command: cd server && python app.py
   ```

4. **高级设置**
   - 点击 "Advanced" 展开高级选项
   - 添加环境变量：
     ```
     SUNO_API_KEY = 你的Suno API密钥
     PYTHON_VERSION = 3.11.0
     ```
   - 免费套餐选择："Free"

5. **部署**
   - 点击 "Create Web Service"
   - 等待部署完成（约 5-10 分钟）
   - 部署成功后，Render 会提供一个 `.onrender.com` 的域名

### 第三步：验证部署

访问 `https://inspiration-station.onrender.com/api/health` 检查服务是否正常运行。

---

## 🔧 部署注意事项

### 依赖问题
- `librosa` 需要系统依赖（ffmpeg），可能在免费套餐上安装失败
- 如果遇到依赖问题，可以考虑：
  1. 使用 Docker 部署（更可控）
  2. 移除 `librosa`，使用其他音频处理库
  3. 升级到付费套餐（支持更多系统依赖）

### 环境变量
部署前需要配置以下环境变量：
```
SUNO_API_KEY=你的Suno API密钥
PYTHON_VERSION=3.11.0
PORT=10000  # Render 自动设置
```

### 免费套餐限制
- Render 免费套餐会自动休眠（15分钟无活动）
- 首次访问需要等待 30-60 秒唤醒
- 每月有带宽和构建时间限制

---

## 🌐 其他部署选项

### 1. Railway.app
- 网址：[railway.app](https://railway.app)
- 优势：$5 免费额度，支持 Python
- 部署：连接 GitHub 仓库，自动部署

### 2. Fly.io
- 网址：[fly.io](https://fly.io)
- 优势：免费套餐包含 3 个小型 VM
- 部署：需要安装 `flyctl` CLI

### 3. PythonAnywhere
- 网址：[pythonanywhere.com](https://www.pythonanywhere.com)
- 优势：专门为 Python 设计，免费套餐支持 Flask
- 部署：上传文件或通过 GitHub 导入

### 4. 国内平台（Gitee + 部署）
- Gitee Pages：仅支持静态文件，不支持 Flask 后端
- 腾讯云/阿里云：需要付费，但网络更好
- 华为云：有免费试用套餐

---

## 🐛 故障排查

### 构建失败
1. 检查 `requirements.txt` 是否完整
2. 查看 Render 构建日志
3. 尝试本地构建：`pip install -r requirements.txt`

### 运行失败
1. 检查环境变量是否配置
2. 查看 Render 运行日志
3. 确认 `startCommand` 是否正确

### 音频分析功能不工作
1. 确认 `librosa` 和 `soundfile` 已安装
2. 检查是否需要系统依赖（ffmpeg）
3. 考虑在免费套餐上禁用音频分析功能

---

## 📝 部署检查清单

- [ ] 代码已推送到 GitHub/Gitee
- [ ] `render.yaml` 已提交（自动部署配置）
- [ ] `requirements.txt` 包含所有依赖
- [ ] 环境变量已配置（`SUNO_API_KEY`）
- [ ] 健康检查端点可访问（`/api/health`）
- [ ] 前端 API 地址已更新（指向生产环境）

---

## 🔐 安全提醒

**重要**：你的 GitHub Personal Access Token 曾在 git remote URL 中暴露。

**立即撤销旧 Token**：
1. 访问 [GitHub Token 设置](https://github.com/settings/tokens)
2. 删除 `workbuddy-git` Token
3. 生成新 Token（仅用于推送代码）
4. 使用新 Token 推送代码

**永远不要**：
- 将 Token 提交到代码中
- 在 git remote URL 中保存 Token
- 在聊天中分享 Token

---

## 📞 需要帮助？

如果遇到部署问题，可以：
1. 查看 Render 官方文档：[render.com/docs](https://render.com/docs)
2. 检查部署日志
3. 向我（WorkBuddy）寻求帮助

祝部署顺利！
