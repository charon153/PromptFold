# 叠句 PromptFold

把随手写下的中文想法整理成能直接发给 AI 的提示词。叠句只接受文字输入，默认离线运行，无需账号或 API 密钥。

[下载 Windows 版](https://github.com/charon153/PromptFold/releases/download/v1.0.0/PromptFold.exe) · [下载单文件网页版](https://github.com/charon153/PromptFold/releases/download/v1.0.0/PromptFold.html) · [查看 v1.0.0 发布说明](https://github.com/charon153/PromptFold/releases/tag/v1.0.0)

![叠句将批量重命名图片的需求整理成 Python 开发提示词，保留了先预览、不能覆盖原文件两项限制](docs/preview.png)

## 第一次使用

| 版本 | 如何打开 | 可用功能 |
| --- | --- | --- |
| [PromptFold.html](https://github.com/charon153/PromptFold/releases/download/v1.0.0/PromptFold.html) | 保存到本机，用现代浏览器打开这个文件即可 | 离线生成、编辑、复制、本次历史 |
| [PromptFold.exe](https://github.com/charon153/PromptFold/releases/download/v1.0.0/PromptFold.exe) | 在有 .NET Framework 4.8 的 64 位 Windows 上双击运行，免安装 | 全部离线功能，可选 Codex 在线精修 |

Windows 版优先打开 Edge 应用窗口，找不到时会尝试默认浏览器。它只在本机 `127.0.0.1` 的临时端口提供页面。正常关窗后，后台进程会在短暂等待后退出。

1. 在「输入想法」中写下需求，也可以从「示例」选择一条。把受众、格式或不能改动的内容写进「补充要求」。
2. 点击「生成 Prompt」或按 **Ctrl + Enter**。如果自动识别的场景不合适，手动切换后再生成。
3. 在右侧核对并编辑，点击「复制 Prompt」，再粘贴到常用的 AI 工具。遇到剪贴板权限限制时，可以手动选中文字复制。

例如，输入「帮我给第一次参加读书会的同学写一封欢迎邮件」，在补充要求里写「语气轻松，200 字以内，时间和地点留空」。切换「精简」「标准」「详细」可以比较三种提示词写法。邮件的字数限制由补充要求控制。

## 本地生成与在线精修

**生成 Prompt** 在当前页面运行 JavaScript 规则，支持通用任务、编程开发、文案写作、学习辅导、图像创作和分析决策。它整理目标和约束，补充相关的检查要点。它不会替你执行提示词中的任务，也不会向外部服务发送输入。规则更适合简短的中文需求，遇到多次更正、歧义、长段材料或代码时，请核对数字、否定条件和原文是否保留。

**本次历史** 只在当前页面保留最近 50 份记录。刷新或关闭页面前，请复制需要留存的内容。

**用 Codex 精修** 只在桌面版中提供。程序会在预设位置查找 `codex.exe`，找到后显示精修按钮。实际使用需要兼容的 CLI 版本、有效登录、网络和账号额度。本页首次使用会先请求确认。此后每次主动点击精修都会发送请求，普通生成仍在本地完成。

- 精修以左侧原文、补充要求、场景和详细程度为输入。右侧手动修改的结果和历史记录不会随请求提交。
- 程序在临时目录启动 CLI，通过标准输入传入请求，读取临时结果文件后尝试清理。在线处理和留存取决于 CLI、服务及账号设置。请勿发送密钥、个人隐私或其他不宜外传的内容。
- 原文与补充要求的上限分别为 20,000 和 4,000 个 UTF-16 代码单元。每个实例同时处理一条精修请求，每分钟最多 12 次，超时为 150 秒。按 **Esc** 或点击停止可中断等待，已经发出的请求无法撤回。
- 程序只检查部分常见的用户安装目录。找不到 CLI、登录不可用、版本不兼容或额度用尽时，仍可使用本地生成。

## 校验下载文件

Windows 可执行文件未做代码签名。下载 [SHA256SUMS.txt](https://github.com/charon153/PromptFold/releases/download/v1.0.0/SHA256SUMS.txt) 后，在下载目录中运行以下命令，将所得 SHA-256 与清单中同名文件的值核对。

```powershell
Get-FileHash -Algorithm SHA256 -Path .\PromptFold.exe
Get-FileHash -Algorithm SHA256 -Path .\PromptFold.html
```

## 从源码构建

下载并解压源码，或使用 Git 克隆仓库。在包含 `work` 的项目根目录中运行命令。构建使用 PowerShell 7，已发布的成品不依赖 PowerShell。

```powershell
git clone https://github.com/charon153/PromptFold.git
cd PromptFold
```

仅构建离线网页时运行以下命令，生成 `outputs/PromptFold.html`。

```powershell
pwsh -NoProfile -File work/build.ps1 -HtmlOnly
```

在 64 位 Windows 上构建两个版本时，需安装 .NET Framework 4.8 并具备其 64 位 C# 编译器。下列命令还会生成 `outputs/PromptFold.exe`。

```powershell
pwsh -NoProfile -File work/build.ps1
```

`work/editor.html` 提供界面，`work/engine.js` 实现离线规则，`work/bridge.js` 处理与本机程序的通信。`work/Host.cs` 将页面和 `work/instructions.txt` 中的精修指令嵌入 EXE。编译器会写入时间戳和模块标识，重新编译的 EXE 哈希可能不同。

## 运行测试

规则测试只需要 Node.js。主机接口测试使用 Python 3.9+ 和上述 Windows 构建环境，自动编译测试程序与模拟命令行工具。

```powershell
node work/engine-tests.cjs
python work/host-tests.py
```

浏览器测试需要 Edge 和 Playwright。先完成对应版本的构建。桌面集成测试还需要能被程序找到的 Codex CLI，它会拦截精修请求并模拟成功、失败和取消。

```powershell
npm install --no-save --package-lock=false playwright
node work/ui-tests.cjs outputs/PromptFold.html
node work/desktop-tests.cjs
```

可选的回环测试在隔离环境中启动实际的 Codex CLI，使用临时测试凭据和本机模拟服务验证请求与中文响应。它不使用真实账号，也不评估线上模型的改写质量。

```powershell
python work/host-tests.py --loopback-cli
```

## 许可证

[MIT License](LICENSE) · Copyright © 2026 charon153
