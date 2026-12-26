<div align="center">

<img src="web-ui/public/hopfort.svg" width="88" height="88" alt="HopFort" />

# HopFort

**基于 Rust 的轻量级开源堡垒机**

一个工作台接入 SSH、SFTP、RDP、VNC 与 Telnet<br />
从浏览器到原生 SSH 客户端，统一授权、管控与审计

[![License](https://img.shields.io/badge/License-Apache--2.0-2255dd.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-1.88%2B-b45309.svg)](Cargo.toml)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-336791.svg)](docker-compose.yml)
[![React](https://img.shields.io/badge/React-TypeScript-087ea4.svg)](web-ui/package.json)

**[在线演示](#在线演示)**　·　**[一键安装](#一键安装)**　·　**[界面预览](#界面预览)**　·　[技术架构](#技术架构)　·　[使用手册](https://hopfort.busoft.cn/docs/)　·　[官网](https://hopfort.busoft.cn/)　·　[反馈问题](https://github.com/shuguang/hopfort/issues)

如果 HopFort 让你的运维工作轻松了一点，欢迎在 [GitHub](https://github.com/shuguang/hopfort) 点个 Star ⭐

<a href="https://hopfort.busoft.cn/images/screen-guide-split.jpg">
  <img src="https://hopfort.busoft.cn/images/screen-guide-split.jpg" width="100%" alt="HopFort Web 运维台，左侧为授权资产树，右侧并排打开两个 SSH 终端" />
</a>

<sub>Web 运维台　·　SSH 多会话分屏　·　[查看操作手册](https://hopfort.busoft.cn/docs/terminal/)</sub>

</div>

## 核心特性

- **三个容器完成部署**　Rust 单一可执行文件内嵌 React 控制台、SSH 网关和任务调度器，配合 PostgreSQL 与 guacd 运行。无需 Redis、独立前端服务或主机 Agent。
- **两种入口共用授权**　在浏览器中分屏、广播命令、传输文件，也可以用 OpenSSH 或 Xshell 选机直连。目标账号由凭据保险箱托管，审计记录保留每位操作者的身份。
- **权限细化到操作**　RBAC 控制管理权限，访问策略限定主机、账号与有效期。文件上传、下载、剪贴板和端口转发可分别授权。
- **高危命令分级处置**　还原终端编辑后的命令，检查管道、复合命令与命令替换。按规则放行、告警、二次确认、拒绝执行或断开会话。
- **从报错直达录像**　搜索 SSH 终端输出中的 `Permission denied`，跳转到命中时间点查看操作上下文。SSH 与 RDP 均支持实时只读监看和强制断开。

## 在线演示

- **演示地址**：https://demo.hopfort.busoft.cn
- **演示账号**：`demo`
- **演示密码**：`Demo@2026`

> 演示账号为只读体验权限，可在运维工作台直接体验 SSH、SFTP、RDP、VNC 与 Telnet 全协议接入、多窗口分屏及高危命令拦截；不包含后台增删改权限，请勿在演示环境中存放任何敏感信息。

## 更多作品

<table>

  <tr>
    <td align="center" width="76">
      <a href="https://app.busoft.cn"><img src=".github/assets/wirecho.png" width="44" height="44" alt="Wirecho" /></a>
    </td>
    <td>
      <a href="https://app.busoft.cn"><strong>Wirecho</strong></a><br />
      面向开发者与物联网工程师的全协议网络与串口调试工具，支持 TCP / UDP / WebSocket / Modbus / DL645 / DL698 等多协议解析与自动化收发测试。
    </td>
  </tr>
  <tr>
    <td align="center" width="76">
      <a href="https://app.busoft.cn"><img src=".github/assets/wiremq.png" width="44" height="44" alt="WireMQ" /></a>
    </td>
    <td>
      <a href="https://app.busoft.cn"><strong>WireMQ</strong></a><br />
      现代跨平台消息队列桌面客户端，支持主流消息中间件的可视化连接管理、主题订阅监控、实时消息收发与格式高亮调试。
    </td>
  </tr>
  <tr>
    <td align="center" width="76">
      <a href="https://app.busoft.cn"><img src=".github/assets/wiretty.svg" width="44" height="44" alt="WireTTY" /></a>
    </td>
    <td>
      <a href="https://app.busoft.cn"><strong>WireTTY</strong></a><br />
      轻量原生跨平台运维终端，支持多主机分组管理、自适应多屏协同、SFTP 可视化文件传输与快捷命令片段。
    </td>
  </tr>
</table>

## 一键安装

推荐在 Linux 服务器上使用预构建镜像。准备 Bash、curl 和 root 或 sudo 权限，在交互式终端执行以下命令。

```bash
curl -fsSL https://hopfort.busoft.cn/scripts/install.sh -o install.sh && bash install.sh
```

[查看安装脚本](scripts/install.sh) · [部署与初始化手册](https://hopfort.busoft.cn/docs/quick-start/)

脚本识别 Docker Compose 或 Podman Compose，引导设置安装目录（默认 `/opt/hopfort`）、端口和管理员账号，自动生成密钥。健康检查通过后，终端显示访问地址与初始登录信息。

| 入口 | 默认地址 | 用途 |
| --- | --- | --- |
| 控制台 | `http://127.0.0.1:8443/` | 在服务器本机访问，远程访问时替换为服务器地址 |
| 健康检查 | `http://127.0.0.1:8443/api/v1/health` | 检查返回的服务名为 `hopfort-server` 且状态为 `OK` |
| SSH 网关 | `2222/tcp` | 使用本地 SSH 客户端连接，需在系统设置中启用网关 |

> [!IMPORTANT]
> 默认 8443 提供 **HTTP**。对外开放前请配置 HTTPS 反向代理和 WebSocket 转发，仅向可信来源开放所需端口。首次登录后修改初始密码，妥善备份安装目录的 `.env`。丢失 `HOPFORT_MASTER_KEY` 将无法解密已托管凭据。

<details>
<summary><strong>备选方案 · 从源码构建部署</strong></summary>

适合需要自行编译或修改源码的环境。源码部署使用 Compose 命名卷，与一键安装的数据目录不同。两种方式默认使用相同的容器名和端口，请选择一种。

```bash
git clone https://github.com/shuguang/hopfort.git
cd hopfort
cp -n .env.example .env
chmod 600 .env
openssl rand -base64 32
openssl rand -base64 32
openssl rand -hex 24
```

将前两次输出分别填入 `.env` 的 `HOPFORT_MASTER_KEY` 和 `HOPFORT_JWT_SECRET`。新增 `POSTGRES_PASSWORD` 并填入第三次输出，再设置独立的 `HOPFORT_INIT_ADMIN_PASSWORD`。数据库容器使用 `POSTGRES_PASSWORD`，仅修改 `DATABASE_URL` 不会更改其初始化密码。已有部署请保留原密钥。

```bash
podman compose up -d --build
podman compose ps
```

使用 Docker 时将 `podman compose` 替换为 `docker compose`。详见[部署与初始化](https://hopfort.busoft.cn/docs/quick-start/)。

</details>

<details>
<summary><strong>首次使用 · 添加主机、分配权限与 SSH 直连示例</strong></summary>

1. **录入资产。** 在[资产管理](https://hopfort.busoft.cn/docs/assets-vault/)添加主机，在[凭据保险箱](https://hopfort.busoft.cn/docs/vault/)托管登录凭据并绑定目标账号。
2. **授予访问权限。** 选择用户、用户组或部门，指定主机、账号、操作权限及截止时间。用[权限反查](https://hopfort.busoft.cn/docs/iam-policies/)核对成员实际可访问的资产。
3. **建立连接。** 成员登录[工作台](https://hopfort.busoft.cn/docs/workbench/)，选择主机和账号，点击「连接」。也可以通过 [SSH 网关](https://hopfort.busoft.cn/docs/gateway/)连接。
4. **核对审计记录。** 在[会话审计](https://hopfort.busoft.cn/docs/sessions-audit/)查看在线会话。退出后，按用户或资产找到历史录像。

例如，HopFort 用户 `alice` 要使用目标账号 `ops` 登录资产 `web-01`，将下方网关地址替换为自己的域名即可。

```bash
# 交互选机
ssh -p 2222 alice@bastion.example.com

# 直连，用户名格式为 HopFort用户#目标账号#资产名或IP
ssh -p 2222 'alice#ops#web-01'@bastion.example.com
```

</details>

## 界面预览

点击截图查看原图，点击标题打开对应的图文手册。 [浏览全部功能 →](https://hopfort.busoft.cn/features/)

### 多协议工作台

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-sftp.jpg"><img src="https://hopfort.busoft.cn/images/screen-sftp.jpg" width="100%" alt="SSH 与 SFTP，在终端旁浏览远程目录，上传和下载文件" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/terminal/">SSH 与 SFTP</a></strong><br />
      <sub>在终端旁浏览远程目录，上传和下载文件</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-extra-rdp-files.jpg"><img src="https://hopfort.busoft.cn/images/screen-extra-rdp-files.jpg" width="100%" alt="Windows 远程桌面，通过虚拟盘在浏览器与 RDP 桌面之间传送文件" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/remote/">Windows 远程桌面</a></strong><br />
      <sub>通过虚拟盘在浏览器与 RDP 桌面之间传送文件</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>更多接入方式与终端工具</strong> · VNC、Telnet、批量广播、命令模板</summary>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-vnc.jpg"><img src="https://hopfort.busoft.cn/images/screen-vnc.jpg" width="100%" alt="VNC 图形桌面，从工作台直接打开远程图形会话" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/remote/">VNC 图形桌面</a></strong><br />
      <sub>从工作台直接打开远程图形会话</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-telnet.jpg"><img src="https://hopfort.busoft.cn/images/screen-telnet.jpg" width="100%" alt="Telnet 终端，在浏览器中访问使用 Telnet 的网络设备" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/remote/">Telnet 终端</a></strong><br />
      <sub>在浏览器中访问使用 Telnet 的网络设备</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-broadcast.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-broadcast.jpg" width="100%" alt="批量命令广播，勾选目标会话，核对范围后统一下发命令" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/terminal/">批量命令广播</a></strong><br />
      <sub>勾选目标会话，核对范围后统一下发命令</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-snippet.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-snippet.jpg" width="100%" alt="参数化命令模板，把重复操作保存为可填写变量的命令" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/snippets/">参数化命令模板</a></strong><br />
      <sub>把重复操作保存为可填写变量的命令</sub>
    </td>
  </tr>
</table>

</details>

### 授权与命令管控

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-user-perms.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-user-perms.jpg" width="100%" alt="用户权限反查，从用户视角核对可访问的主机与账号" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/iam-policies/">用户权限反查</a></strong><br />
      <sub>从用户视角核对可访问的主机与账号</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-sandbox.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-sandbox.jpg" width="100%" alt="命令策略沙箱，在沙箱中预演命令，核对匹配规则与处置结果" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/rules/">命令策略沙箱</a></strong><br />
      <sub>在沙箱中预演命令，核对匹配规则与处置结果</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>查看权限配置</strong> · RBAC 权限树、访问策略预览</summary>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-role-tree.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-role-tree.jpg" width="100%" alt="角色权限树，按菜单与操作分配管理权限" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/roles/">角色权限树</a></strong><br />
      <sub>按菜单与操作分配管理权限</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-policy-preview.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-policy-preview.jpg" width="100%" alt="授权策略预览，集中核对授权对象、目标资产和操作范围" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/iam-policies/">授权策略预览</a></strong><br />
      <sub>集中核对授权对象、目标资产和操作范围</sub>
    </td>
  </tr>
</table>

</details>

### 会话监看与审计回放

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-search.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-search.jpg" width="100%" alt="SSH 录像全文检索，从终端输出检索关键词，定位命中时间点" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/sessions-audit/">SSH 录像全文检索</a></strong><br />
      <sub>从终端输出检索关键词，定位命中时间点</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-extra-rdp-replay.jpg"><img src="https://hopfort.busoft.cn/images/screen-extra-rdp-replay.jpg" width="100%" alt="RDP 录像回放，沿时间轴定位桌面操作，支持流式加载与倍速播放" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/sessions-audit/">RDP 录像回放</a></strong><br />
      <sub>沿时间轴定位桌面操作，支持流式加载与倍速播放</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>查看在线监看与系统运维</strong> · 实时桌面、运营概览、组件监控、备份恢复</summary>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-extra-rdp-watch.jpg"><img src="https://hopfort.busoft.cn/images/screen-extra-rdp-watch.jpg" width="100%" alt="RDP 实时监看，只读查看在线远程桌面" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/sessions-audit/">RDP 实时监看</a></strong><br />
      <sub>只读查看在线远程桌面</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-dashboard.jpg"><img src="https://hopfort.busoft.cn/images/screen-dashboard.jpg" width="100%" alt="运营概览，汇总资产、会话趋势与近期运维活动" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/workbench/">运营概览</a></strong><br />
      <sub>汇总资产、会话趋势与近期运维活动</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-monitor.jpg"><img src="https://hopfort.busoft.cn/images/screen-monitor.jpg" width="100%" alt="系统监控，查看资源使用趋势与核心组件状态" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/monitor-tools/">系统监控</a></strong><br />
      <sub>查看资源使用趋势与核心组件状态</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://hopfort.busoft.cn/images/screen-guide-backup.jpg"><img src="https://hopfort.busoft.cn/images/screen-guide-backup.jpg" width="100%" alt="加密备份与恢复，管理备份文件，配置自动备份与留存" /></a><br />
      <strong><a href="https://hopfort.busoft.cn/docs/backup/">加密备份与恢复</a></strong><br />
      <sub>管理备份文件，配置自动备份与留存</sub>
    </td>
  </tr>
</table>

</details>

<details>
<summary><strong>按模块查阅使用手册</strong> · 身份认证、资产、授权、运维、审计与系统设置</summary>

| 模块 | 主要能力 | 使用手册 |
| --- | --- | --- |
| 身份认证 | Passkey / WebAuthn、TOTP 与一次性恢复码、敏感操作二次验证、登录设备管理 | [个人中心](https://hopfort.busoft.cn/docs/profile/) · [安全设置](https://hopfort.busoft.cn/docs/settings/) |
| 资产与凭据 | 树形分组、CSV 批量导入、连通性探测、SSH 密钥生成与引用反查。密码和私钥采用 [KEK / DEK 信封加密](crates/vault-crypto/src/envelope.rs) | [主机管理](https://hopfort.busoft.cn/docs/assets-vault/) · [凭据保险箱](https://hopfort.busoft.cn/docs/vault/) |
| 权限与策略 | 多角色权限树、IP 黑白名单与模拟检测、临时授权、命令策略沙箱 | [角色与 IP](https://hopfort.busoft.cn/docs/roles/) · [授权策略](https://hopfort.busoft.cn/docs/iam-policies/) · [命令过滤](https://hopfort.busoft.cn/docs/rules/) |
| 运维工作台 | 资产收藏、多窗口与纯净模式、参数化命令模板、个人与共享命令集 | [工作台](https://hopfort.busoft.cn/docs/workbench/) · [命令集](https://hopfort.busoft.cn/docs/snippets/) |
| 审计与追溯 | 在线会话监看、录像检索、动态水印、登录与变更日志、命令与文件传输审计、CSV 导出 | [会话录像](https://hopfort.busoft.cn/docs/sessions-audit/) · [审计日志](https://hopfort.busoft.cn/docs/logs/) |
| 系统运维 | 组件健康检查、网络诊断、SMTP 事件通知、日志与录像留存、加密备份与恢复 | [系统监控](https://hopfort.busoft.cn/docs/monitor-tools/) · [邮件通知](https://hopfort.busoft.cn/docs/mail/) · [备份恢复](https://hopfort.busoft.cn/docs/backup/) |

</details>

## 技术架构

```mermaid
flowchart LR
    Browser[浏览器] -->|HTTP / WebSocket| Server[[hopfort-server]]
    Terminal[SSH 客户端] -->|SSH| Server
    Server -->|SSH / SFTP| Linux[服务器]
    Server --> Guacd[guacd]
    Guacd -->|RDP / VNC / Telnet| Remote[桌面与网络设备]
    Server --> DB[(PostgreSQL)]
    Server --> Files[(录像与备份)]
    style Server fill:#1655df,stroke:#1045b6,color:#fff
```

| 机制 | 实现 |
| --- | --- |
| [终端输入还原](crates/gateway-ssh/src/vt_tracker.rs) | 通过 VT100 终端状态跟踪 Tab 补全、退格编辑与历史命令，提取提交时的命令行。 |
| [命令规则匹配](crates/gateway-ssh/src/cmd_filter.rs) | 先检查整行，再检查管道、复合命令及命令替换中的子命令，按规则优先级判定。 |
| [凭据加密](crates/vault-crypto/src/envelope.rs) | 使用数据密钥（DEK）加密凭据，主密钥（KEK）保护数据密钥。恢复时需要保留原主密钥。 |
| [会话录像](crates/storage-record/src/asciicast.rs) | SSH 采用 asciicast v2 与 Zstd 流式压缩。PostgreSQL 保存审计索引，录像文件单独落盘。 |

## 日常维护

通过安装脚本注册全局命令后，可在服务器上执行以下操作。源码部署请在仓库目录使用对应的 Compose 命令。

| 命令 | 用途 |
| --- | --- |
| `hopfort status` | 查看容器状态和访问地址 |
| `hopfort logs` | 查看主服务最近 50 行日志 |
| `hopfort start` | 沿用现有配置创建缺失的容器并启动服务 |
| `hopfort restart` | 重启现有容器 |
| `hopfort upgrade` | 拉取配置中指定的主服务镜像并重建主服务 |

升级前请先[备份并核对恢复条件](https://hopfort.busoft.cn/docs/backup/)。若首次拉取镜像失败，保留安装目录，重新运行脚本并选择「恢复启动」。修改初始化密码变量不会重置数据库中已有账号的密码。

## 支持与反馈

欢迎通过 [GitHub Issues](https://github.com/shuguang/hopfort/issues) 报告问题或提出功能建议。报告问题时，请附上版本、部署方式、复现步骤和脱敏日志，避免上传完整 `.env`、私钥或真实登录凭据。其他问题可通过[官网支持与反馈](https://hopfort.busoft.cn/contact/)联系维护者。

## 许可证

HopFort 基于 [Apache License 2.0](LICENSE) 开源。

---

社区交流：[LINUX DO](https://linux.do/)
