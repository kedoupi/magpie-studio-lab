# <img src="assets/icon.svg" width="36" height="36" alt=""> Studio Lab for Magpie

[English](README.md) · [版本下载](https://github.com/kedoupi/magpie-studio-lab/releases/tag/v1.4.0) · [配置说明](docs/configuration.md) · [安全说明](SECURITY.md) · [MIT 许可证](LICENSE)

在 [Magpie](https://usemagpie.ai/docs/plugins) 里使用已有的 [AIStudio2API](https://github.com/Mag1cFall/AIStudio2API) Playground 模型。Studio Lab 自动发现对话模型，支持普通和流式回复，在额度卡上显示账号池状态。开启明细后，还能查看最多 5 个账号的今日统计和冷却时间，卡片只显示账号编号。

## 安装 v1.4.0

**已有 AIStudio2API**，准备好可信的服务地址和模型 API Key 即可。**还没安装**，请先[下载 AIStudio2API](https://github.com/Mag1cFall/AIStudio2API/releases)，添加有权使用的账号并启动 Playground。插件不会代装或管理该服务。

在运行 Magpie 的机器上执行以下命令。Magpie 使用 Bun 加载插件，无需编译或执行 npm install。

```sh
magpie plugin add 'github:kedoupi/magpie-studio-lab#v1.4.0'
```

也可以下载并解压 [v1.4.0 源码包](https://github.com/kedoupi/magpie-studio-lab/archive/refs/tags/v1.4.0.zip)，在解压目录的上一级执行 `magpie plugin add ./magpie-studio-lab-1.4.0`，安装后保留该目录。两种方式选一种，避免重复安装。若需固定到已审查的提交，可将 `#` 后的版本标签替换为完整提交 ID。

## 连接与验证

1. 在 Magpie 里选择 **Studio Lab** 登录。填入**服务地址**，例如 `https://studio.example.org/team/v1`。也可以填写服务根地址。仅本机回环地址允许 HTTP。
2. 输入该服务的**模型 API Key**。请勿填写 Google 密码或后台管理密码。Magpie 会把密钥和规范化后的服务地址保存在插件认证存储中。
3. 在额度卡点**测试连接**，检查服务状态和对话模型数量。这一步不会发送对话。要验证实际回复，可在客户端选择一个 Studio Lab 模型发送短题，这会使用账号额度。

插件提示和卡片使用中文。点**刷新状态**可更新卡片。启用明细且宿主支持卡片操作时，点**查看详情**可查看成功、失败、取消及限流次数。

## 选择显示内容

| 模式 | 显示内容 |
| --- | --- |
| `pool`（默认） | 服务允许匿名访问时，显示状态和账号池汇总 |
| `details` | 已有读取权限时，查看账号状态、今日请求和冷却时间 |
| `authenticated` | 仅在明确绑定的 HTTPS 服务上使用临时管理会话读取明细 |
| `health` / `off` | 只查进程健康状态 / 关闭状态查询 |
| `managed` | 对接另行部署的本机管理器 |

建议先用默认设置。状态接口要求管理权限时，保留服务认证，模型密钥仍可独立用于对话。启用明细前请阅读[配置说明与风险](docs/configuration.md)。请求数和并发数不能换算成剩余额度。

## 找不到模型时

先确认 Playground 正在运行，Magpie 已开启订阅账号发现，再刷新目录并检查 Magpie 的模型选择。目录里有模型也不代表当前套餐有权调用。图片输入和工具调用取决于模型。插件不支持 Build、图片生成和转写。Google 登录和账号调度由 AIStudio2API 负责。

## 兼容性

已使用 Magpie 0.1.6658 宿主和模拟后端验证。另外，连接 AIStudio2API 0.4.1 实测了 Flash Lite 普通和流式回复。详见[架构与离线测试](docs/architecture.md)及[更新记录](CHANGELOG.md)。

独立项目，与 Google、Magpie、AIStudio2API 无官方关联。请先核实账号和服务的使用授权、费用及数据政策。
