# <img src="assets/icon.svg" width="36" height="36" alt=""> Studio Lab for Magpie

[English](README.md) · [版本下载](https://github.com/kedoupi/magpie-studio-lab/releases/tag/v1.4.0) · [配置说明](docs/configuration.md) · [安全说明](SECURITY.md) · [MIT 许可证](LICENSE)

把已有的 [AIStudio2API](https://github.com/Mag1cFall/AIStudio2API) Playground 接入 [Magpie](https://usemagpie.ai/)，自动发现对话模型，支持普通和流式回复。在额度卡上就能查看账号池忙闲、测试连接。

**[在 Magpie 中打开安装页](https://usemagpie.ai/p/github/kedoupi/magpie-studio-lab)** · [先下载 AIStudio2API](https://github.com/Mag1cFall/AIStudio2API/releases)

<p>
  <img src="docs/images/pool.png" width="380" alt="默认汇总，服务已就绪，3 个账号中 2 个空闲、1 个忙碌">
  <img src="docs/images/details.png" width="380" alt="可选明细，按编号显示今日请求、成功率和冷却时间">
</p>

*Magpie 额度卡示例，使用模拟数据。第一张是默认汇总，第二张是开启明细后有账号冷却的情况。*

## 首次安装

**已有服务**，请准备好模型 API Key，并确认服务地址可信、从 Magpie 所在机器可以访问。**还没部署**，请先[安装 AIStudio2API](https://github.com/Mag1cFall/AIStudio2API/releases)，添加有权使用的账号并启动 Playground。插件不会代装或管理该服务。

1. **安装插件**。在装有 Magpie 的机器上[打开安装页](https://usemagpie.ai/p/github/kedoupi/magpie-studio-lab)，允许浏览器打开 Magpie。核对来源为 `kedoupi/magpie-studio-lab`，确认信任后点**安装**。链接使用仓库当前版本，点击链接本身不会安装。
2. **登录 Studio Lab**。选择**连接已有 AIStudio2API**，输入服务根地址或带 `/v1` 的地址，例如 `https://studio.example.org/team/v1`。仅本机回环地址允许 HTTP。
3. **填写模型 API Key**。只用该服务签发的模型密钥。请勿填写 Google 密码或后台管理密码。Magpie 会把密钥和规范化后的服务地址保存在插件认证存储中。
4. **验证连接**。使用默认设置，在 Studio Lab 额度卡点**测试连接**。看到「已就绪」和「模型目录可读」且模型数大于零，就可以在客户端选模型了。这一步不发对话，实际聊天会使用账号额度。

<details>
<summary>安装页打不开，或想固定到 v1.4.0？</summary>

以下方式可以替代第 1 步，只选一种。Magpie 使用 Bun 加载插件，无需编译或执行 `npm install`。

```sh
magpie plugin add 'github:kedoupi/magpie-studio-lab#v1.4.0'
```

也可以下载并解压 [v1.4.0 源码包](https://github.com/kedoupi/magpie-studio-lab/archive/refs/tags/v1.4.0.zip)，在解压目录的上一级执行 `magpie plugin add ./magpie-studio-lab-1.4.0`。保留解压目录。安装完成后从第 2 步继续。若需固定到已审查的提交，可将命令中 `#` 后的版本标签替换为完整提交 ID。

</details>

## 选择显示内容

| 模式 | 显示内容 |
| --- | --- |
| `pool`（默认） | 服务允许匿名访问时，显示状态和账号池汇总 |
| `details` | 已有读取权限时，查看账号状态、今日请求和冷却时间 |
| `authenticated` | 仅在明确绑定的 HTTPS 服务上使用临时管理会话读取明细 |
| `health` / `off` | 只查进程健康状态 / 关闭状态查询 |
| `managed` | 对接另行部署的本机管理器 |

建议先用默认设置。状态接口要求管理权限时，保留服务认证，模型密钥仍可独立用于对话。启用明细前请阅读[配置说明与风险](docs/configuration.md)。请求数和并发数不能换算成剩余额度。

插件提示和卡片使用中文。点**刷新状态**可更新卡片。明细使用编号代替账号名。账号超过 5 个时只显示汇总。启用明细且宿主支持卡片操作时，点**查看详情**可查看成功、失败、取消及限流次数。

## 常见问题

| 现象 | 先检查 |
| --- | --- |
| 服务认证失败 | 确认填写的是该服务的模型 API Key。更换地址或端口后重新登录。 |
| 账号统计需管理认证 | 如果模型目录可读，仍可尝试对话。保留后台认证，无需为显示统计关闭它。 |
| 目录为空或客户端缺少模型 | 确认 Playground 正在运行，Magpie 已开启订阅账号发现，再刷新目录并检查网关的模型选择。 |

目录里有模型也不代表当前套餐有权调用。图片输入和工具调用取决于模型。插件不支持 Build、图片生成和转写。Google 登录和账号调度由 AIStudio2API 负责。

## 兼容性

已使用 Magpie 0.1.6658 宿主和模拟后端验证。另外，连接 AIStudio2API 0.4.1 实测了 Flash Lite 普通和流式回复。详见[架构与离线测试](docs/architecture.md)及[更新记录](CHANGELOG.md)。

独立项目，与 Google、Magpie、AIStudio2API 无官方关联。请先核实账号和服务的使用授权、费用及数据政策。
