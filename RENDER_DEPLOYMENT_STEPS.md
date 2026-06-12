# 🚀 部署到 Render.com - 详细步骤

## 📍 仓库信息
- **GitHub 仓库**: https://github.com/kerrie333/inspiration-station
- **分支**: main
- **仓库状态**: ✅ 已推送最新代码

---

## 🎯 部署步骤（约 10 分钟）

### 第 1 步：注册 Render.com

1. 访问：https://render.com
2. 点击右上角 **"Get Started for Free"**
3. 选择 **"Sign up with GitHub"**（用 GitHub 账号登录）
4. 授权 Render 访问你的 GitHub 账号

---

### 第 2 步：创建 Web Service

1. 登录后，点击右上角 **"New +"**
2. 选择 **"Web Service"**
3. 在 "Connect a repository" 页面：
   - 找到 `inspiration-station` 仓库
   - 如果没看到，点击 **"Configure account"** 授权访问所有仓库
   - 然后刷新页面
4. 点击仓库名称旁边的 **"Connect"**

---

### 第 3 步：配置服务

在配置页面填写以下信息：

| 字段 | 值 |
|------|-----|
| **Name** | `inspiration-station`（或你喜欢的名字） |
| **Environment** | `Python 3` |
| **Region** | 选择最近的（如 `Oregon (US West)` 或 `Frankfurt (EU Central)`） |
| **Branch** | `main` |
| **Build Command** | `pip install -r requirements.txt` |
| **Start Command** | `cd server && python app.py` |

**重要**：在 "Advanced" 部分添加环境变量：

| Key | Value |
|-----|-------|
| `SUNO_API_KEY` | 你的 Suno API 密钥（在 open.suno.cn 获取） |
| `PYTHON_VERSION` | `3.11.0` |

---

### 第 4 步：选择套餐

- 选择 **"Free"** 套餐（免费）
- 点击 **"Create Web Service"**

---

### 第 5 步：等待部署

1. Render 会自动开始构建和部署
2. 在 "Events" 标签页可以看到实时日志
3. 等待约 5-10 分钟
4. 部署成功后，会显示一个 URL，类似：
   ```
   https://inspiration-station.onrender.com
   ```

---

### 第 6 步：验证部署

1. 访问：`https://inspiration-station.onrender.com/api/health`
2. 应该看到：
   ```json
   {"status": "ok"}
   ```
3. 访问主页：`https://inspiration-station.onrender.com`
4. 应该看到 Bilibili Beats 应用界面

---

## ⚠️ 常见问题

### 1. 构建失败（`librosa` 安装错误）

**原因**：免费套餐不支持 `librosa` 的系统依赖（ffmpeg）

**解决方案**：
- 方案 A：升级到付费套餐（$7/月）
- 方案 B：移除音频分析功能（暂时禁用 `librosa`）
- 方案 C：使用 Docker 部署（更复杂）

**临时修复**（移除 `librosa`）：
```bash
# 在 requirements.txt 中注释掉 librosa
# librosa>=0.10.0
```

然后提交并推送代码，Render 会自动重新部署。

---

### 2. 应用无法启动

**检查**：
1. 查看 Render 日志（"Logs" 标签页）
2. 确认环境变量 `SUNO_API_KEY` 已设置
3. 确认 `Start Command` 正确：`cd server && python app.py`

---

### 3. 免费套餐休眠

**原因**：15 分钟无活动会自动休眠

**解决方案**：
1. 使用 [UptimeRobot](https://uptimerobot.com) 定时 ping 你的应用
2. 或升级到付费套餐

---

## 🔗 部署后的下一步

1. **测试应用**：访问你的 Render URL，测试所有功能
2. **配置域名**（可选）：在 Render 设置中添加自定义域名
3. **监控日志**：在 Render 控制台查看应用日志
4. **更新代码**：每次推送到 GitHub main 分支，Render 会自动重新部署

---

## 📞 需要帮助？

如果遇到问题，可以：
1. 查看 Render 文档：https://render.com/docs
2. 查看部署日志
3. 向我（WorkBuddy）寻求帮助

---

## ✅ 部署检查清单

- [ ] 代码已推送到 GitHub
- [ ] Render.com 账号已注册
- [ ] Web Service 已创建
- [ ] 环境变量已配置（`SUNO_API_KEY`）
- [ ] 部署成功，应用可访问
- [ ] 健康检查通过（`/api/health`）
- [ ] 主页正常显示

---

祝你部署顺利！🎉
