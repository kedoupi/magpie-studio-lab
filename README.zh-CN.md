# Studio Lab

[English](README.md) · [配置说明](docs/configuration.md) · [安全说明](SECURITY.md) · [更新记录](CHANGELOG.md)

把已有的 [AIStudio2API](https://github.com/Mag1cFall/AIStudio2API) 接到 [Magpie](https://usemagpie.ai/docs/plugins)。自动发现 Playground 对话模型，支持流式回复，在额度卡里查看账号池、冷却和今日请求统计。

**当前为 1.4.0 开发版，尚未公开发布。** 插件由 Magpie 使用 Bun 运行，无第三方运行依赖。

## 三步开始

1. **准备服务。** 已有 AIStudio2API 可直接使用。未安装请先从[官方发行页](https://github.com/Mag1cFall/AIStudio2API/releases)下载，添加有权使用的账号并启动 Playground。插件不代装、启停或升级服务。
2. **安装插件。** 在可信源码目录的上一级执行以下命令。安装后保留该目录，同一供应商避免重复安装。

   ```sh
   magpie plugin add ./magpie-studio-lab
   ```

   宿主能访问 GitHub 仓库时，也可使用 `magpie plugin add github:kedoupi/magpie-studio-lab`。末尾加 `#` 和完整提交 ID 可固定版本。
3. **连接服务。** 在 Magpie 选择 Studio Lab 登录。填入可信服务的根地址或以 `/v1` 结尾的地址，例如 `https://studio.example.org/team/v1`，再输入**模型 API Key**。仅本机回环可用 HTTP。Magpie 的插件认证存储会保留密钥和规范化的服务地址。不要在登录框填 Google 或后台管理密码。

## 从额度卡判断问题

- **测试连接** 检查状态和模型数量，不发送对话。目录能读不保证每个模型都有调用权限。
- **刷新状态** 更新账号池。默认只查匿名汇总。若提示需要管理认证，模型密钥仍可独立用于对话。
- **查看详情** 在支持卡片操作的宿主上显示今天成功、失败、取消和限流的次数。按北京时间零点统计，成功率不计取消。账号编号随后台顺序变化，最多显示五个账号，超过时只显示汇总。统计不可用时不按零次计算。
- **冷却** 分账号全局和单模型两种。模型冷却显示最早结束的一项。请求数和并发数不能换算成剩余额度。

## 启用账号明细

在插件选项中设置 `{"statusMode":"details"}`，适用于已经允许本机读取管理接口的服务。开启管理登录的服务可选择绑定 HTTPS 地址的 `authenticated` 模式，详见[详细配置与风险](docs/configuration.md)。无需为此关闭服务认证。没有管理权限可保持默认的 `pool`，也可以只查进程 `health` 或关闭查询 `off`。

支持 JSON 和流式聊天。图片输入、工具调用依模型而定。不支持图片生成、转写或 Build。账号登录和调度由后端负责。刷新后新模型是否进入网关由 Magpie 的选择规则决定。

使用 Magpie 0.1.6658 插件宿主与模拟的 AIStudio2API 0.4.1 响应验证。开发和离线测试见[架构说明](docs/architecture.md)。

独立项目，与 Google、Magpie、AIStudio2API 无官方关联。请先核实账号和服务的使用授权、费用及数据政策。[MIT 许可证](LICENSE)。
