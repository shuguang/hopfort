#!/usr/bin/env bash
# HopFort 步哨 · 交互式一键部署与运维脚本（兼容 Docker / Podman）
# 使用方式：
#   curl -fsSL https://hopfort.busoft.cn/scripts/install.sh -o install.sh && bash install.sh

set -euo pipefail

# ======================== 默认镜像与常量配置 ========================
DEFAULT_INSTALL_DIR="/opt/hopfort"
DEFAULT_WEB_PORT="8443"
DEFAULT_SSH_PORT="2222"
DEFAULT_ADMIN_USER="admin"

HOPFORT_IMAGE="${HOPFORT_IMAGE:-crpi-z0cedko7rqs4akdq.cn-hangzhou.personal.cr.aliyuncs.com/busoft/hopfort:latest}"
POSTGRES_IMAGE_PATH="library/postgres:16-alpine"
GUACD_IMAGE_PATH="guacamole/guacd:1.6.0"
MIRROR_DAOCLOUD="docker.m.daocloud.io"
MIRROR_TENCENT="mirror.ccs.tencentyun.com"
MIRROR_1MS="docker.1ms.run"
MIRROR_DOCKERHUB="docker.io"

# ======================== 终端配色与日志工具 ========================
if [[ -t 1 ]]; then
  C_RESET="\033[0m"
  C_BOLD="\033[1m"
  C_BLUE="\033[34m"
  C_CYAN="\033[36m"
  C_GREEN="\033[32m"
  C_YELLOW="\033[33m"
  C_RED="\033[31m"
  C_DIM="\033[2m"
else
  C_RESET="" C_BOLD="" C_BLUE="" C_CYAN="" C_GREEN="" C_YELLOW="" C_RED="" C_DIM=""
fi

info()    { printf "${C_BLUE}[INFO]${C_RESET} %s\n" "$*"; }
success() { printf "${C_GREEN}[OK]${C_RESET}   %s\n" "$*"; }
warn()    { printf "${C_YELLOW}[WARN]${C_RESET} %s\n" "$*" >&2; }
error()   { printf "${C_RED}[ERR]${C_RESET}  %s\n" "$*" >&2; }

print_banner() {
  printf "\n"
  printf "${C_CYAN}${C_BOLD}============================================================${C_RESET}\n"
  printf "${C_CYAN}${C_BOLD}         HopFort · 步哨  开源运维安全堡垒机 一键部署         ${C_RESET}\n"
  printf "${C_CYAN}${C_BOLD}============================================================${C_RESET}\n"
  printf "${C_DIM}官网文档: https://hopfort.busoft.cn  |  协议: Apache-2.0${C_RESET}\n\n"
}

# ======================== 环境与工具检测 ========================
CONTAINER_ENGINE=""
COMPOSE_CMD=()

try_detect_runtime() {
  CONTAINER_ENGINE=""
  COMPOSE_CMD=()

  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      CONTAINER_ENGINE="docker"
      if docker compose version >/dev/null 2>&1; then
        COMPOSE_CMD=(docker compose)
      elif command -v docker-compose >/dev/null 2>&1; then
        COMPOSE_CMD=(docker-compose)
      fi
      if (( ${#COMPOSE_CMD[@]} > 0 )); then return 0; fi
    fi
  fi

  if command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1; then
    CONTAINER_ENGINE="podman"
    if podman compose version >/dev/null 2>&1; then
      COMPOSE_CMD=(podman compose)
    elif command -v podman-compose >/dev/null 2>&1; then
      COMPOSE_CMD=(podman-compose)
    fi
    return 0
  fi

  return 1
}

install_docker_rpm_fallback() {
  local mirror_base="${1:-https://mirrors.aliyun.com/docker-ce}"
  local pkg_mgr=""
  if command -v dnf >/dev/null 2>&1; then
    pkg_mgr="dnf"
  elif command -v yum >/dev/null 2>&1; then
    pkg_mgr="yum"
  else
    return 1
  fi

  info "使用 ${pkg_mgr} + ${mirror_base} 源自动安装 Docker（兼容国产/RHEL 系发行版）..."
  "${pkg_mgr}" install -y ca-certificates curl >/dev/null 2>&1 || true
  mkdir -p /etc/yum.repos.d
  curl -fsSL "${mirror_base}/linux/centos/docker-ce.repo" -o /etc/yum.repos.d/docker-ce.repo
  # 将官方 download.docker.com 地址替换为所选大厂镜像地址
  sed -i "s|https://download.docker.com|${mirror_base}|g" /etc/yum.repos.d/docker-ce.repo

  # Alibaba Cloud Linux / openEuler / Kylin 等发行版的 $releasever 与 CentOS 不一致，自动映射至 CentOS 8 兼容源
  local os_id=""
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    os_id="$(. /etc/os-release && printf '%s' "${ID:-}" | tr '[:upper:]' '[:lower:]')"
  fi
  case "${os_id}" in
    alinux|openeuler|kylin|uos|opencloudos|tencentos)
      sed -i 's/\$releasever/8/g' /etc/yum.repos.d/docker-ce.repo
      ;;
  esac

  "${pkg_mgr}" makecache -y >/dev/null 2>&1 || true
  "${pkg_mgr}" install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
}

install_docker_deb_with_mirror() {
  local mirror_base="$1"
  local os_id="$2"
  local codename=""
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    codename="$(. /etc/os-release && printf '%s' "${VERSION_CODENAME:-}")"
  fi
  if [[ -z "${codename}" ]]; then
    return 1
  fi
  info "使用 apt + ${mirror_base} 源安装 Docker..."
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "${mirror_base}/linux/${os_id}/gpg" | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  printf "deb [arch=%s signed-by=/etc/apt/keyrings/docker.gpg] %s/linux/%s %s stable\n" \
    "$(dpkg --print-architecture)" "${mirror_base}" "${os_id}" "${codename}" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
}

install_docker_auto() {
  if [[ "$(uname -s)" != "Linux" ]]; then
    error "自动安装容器引擎仅支持 Linux 服务器，请先在当前系统手动安装 Docker 或 Podman。"
    exit 1
  fi
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    error "自动安装 Docker 需要 root 权限，请使用 sudo bash install.sh 重新运行。"
    exit 1
  fi

  printf "\n请选择 Docker Engine 安装镜像源：\n"
  printf "  1) 阿里云镜像源（推荐国内服务器）\n"
  printf "  2) 腾讯云镜像源\n"
  printf "  3) 清华大学开源镜像源（TUNA）\n"
  printf "  4) 华为云镜像源\n"
  printf "  5) Docker 官方源（海外服务器）\n"
  local src_choice mirror_base
  src_choice="$(prompt_value "请选择 (1 ~ 5)" "1")"
  case "${src_choice}" in
    2) mirror_base="https://mirrors.cloud.tencent.com/docker-ce" ;;
    3) mirror_base="https://mirrors.tuna.tsinghua.edu.cn/docker-ce" ;;
    4) mirror_base="https://mirrors.huaweicloud.com/docker-ce" ;;
    5) mirror_base="https://download.docker.com" ;;
    *) mirror_base="https://mirrors.aliyun.com/docker-ce" ;;
  esac

  local os_id=""
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    os_id="$(. /etc/os-release && printf '%s' "${ID:-}" | tr '[:upper:]' '[:lower:]')"
  fi

  info "正在安装 Docker Engine 与 docker-compose 插件（可能需要 1~3 分钟）..."
  case "${os_id}" in
    alinux|anolis|openeuler|kylin|uos|opencloudos|tencentos)
      install_docker_rpm_fallback "${mirror_base}"
      ;;
    ubuntu|debian)
      if [[ "${src_choice}" == "5" ]]; then
        curl -fsSL https://get.docker.com | sh
      elif [[ "${src_choice}" == "1" ]]; then
        curl -fsSL https://get.docker.com | sh -s -- --mirror Aliyun || install_docker_deb_with_mirror "${mirror_base}" "${os_id}"
      else
        install_docker_deb_with_mirror "${mirror_base}" "${os_id}" || curl -fsSL https://get.docker.com | sh -s -- --mirror Aliyun
      fi
      ;;
    *)
      if [[ "${src_choice}" == "5" ]]; then
        curl -fsSL https://get.docker.com | sh || install_docker_rpm_fallback "${mirror_base}"
      elif [[ "${src_choice}" == "1" ]]; then
        curl -fsSL https://get.docker.com | sh -s -- --mirror Aliyun || install_docker_rpm_fallback "${mirror_base}"
      else
        install_docker_rpm_fallback "${mirror_base}" || curl -fsSL https://get.docker.com | sh -s -- --mirror Aliyun
      fi
      ;;
  esac

  if command -v systemctl >/dev/null 2>&1; then
    systemctl enable --now docker || true
  elif command -v service >/dev/null 2>&1; then
    service docker start || true
  fi

  success "Docker 安装并启动完成。"
}

install_compose_plugin_auto() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    error "安装 docker-compose-plugin 需要 root 权限，请使用 sudo bash install.sh 重新运行。"
    exit 1
  fi
  info "正在安装 docker-compose-plugin..."
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y && apt-get install -y docker-compose-plugin
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y docker-compose-plugin
  elif command -v yum >/dev/null 2>&1; then
    yum install -y docker-compose-plugin
  else
    error "无法识别当前系统包管理器，请手动安装 docker-compose-plugin 后重试。"
    exit 1
  fi
}

detect_runtime() {
  try_detect_runtime || true

  if [[ -z "${CONTAINER_ENGINE}" ]]; then
    if command -v docker >/dev/null 2>&1 || command -v podman >/dev/null 2>&1; then
      error "已安装容器引擎但无法连接，请检查服务状态和权限。"
      return 1
    fi
    warn "未检测到可用的 Docker 或 Podman 容器运行时。"
    local confirm_install
    read -r -p "是否立即自动安装 Docker（含 docker compose）？[Y/n]: " confirm_install </dev/tty
    if [[ "${confirm_install}" =~ ^[Nn]$ ]]; then
      info "已取消自动安装，请先手动安装 Docker 或 Podman 后再运行本脚本。"
      exit 0
    fi
    install_docker_auto
    try_detect_runtime || true
  elif [[ "${CONTAINER_ENGINE}" == "docker" && ${#COMPOSE_CMD[@]} -eq 0 ]]; then
    warn "已检测到 Docker，但缺少 docker compose 插件。"
    local confirm_compose
    read -r -p "是否立即自动安装 docker-compose-plugin？[Y/n]: " confirm_compose </dev/tty
    if [[ "${confirm_compose}" =~ ^[Nn]$ ]]; then
      exit 0
    fi
    install_compose_plugin_auto
    try_detect_runtime || true
  fi

  if [[ -z "${CONTAINER_ENGINE}" || ${#COMPOSE_CMD[@]} -eq 0 ]]; then
    error "容器运行时或 Compose 插件仍不可用，请检查安装日志后重试。"
    exit 1
  fi

  success "检测到容器运行时: ${CONTAINER_ENGINE}（${COMPOSE_CMD[*]}）"
}

gen_random_base64_32() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32 | tr -d '\r\n'
  else
    head -c 32 /dev/urandom | base64 | tr -d '\r\n'
  fi
}

gen_random_password() {
  local len="${1:-16}" random
  random="$(gen_random_base64_32)" || return 1
  random="${random//[!a-zA-Z0-9]/}"
  if (( ${#random} < len )); then
    error "生成随机密码失败，请重试。"
    return 1
  fi
  printf '%s' "${random:0:len}"
}

is_port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tlnH "sport = :${port}" 2>/dev/null | grep -q .
  elif command -v netstat >/dev/null 2>&1; then
    netstat -tln 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${port}$"
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"${port}" -sTCP:LISTEN >/dev/null 2>&1
  else
    return 1
  fi
}

is_valid_port() {
  local port="$1"
  [[ "${port}" =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1 && port <= 65535 ))
}

detect_host_ip() {
  local ip=""
  if command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  if [[ -z "${ip}" ]] && command -v ip >/dev/null 2>&1; then
    ip="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  fi
  if [[ -z "${ip}" ]]; then
    ip="127.0.0.1"
  fi
  printf "%s" "${ip}"
}

prompt_value() {
  local prompt_text="$1"
  local default_val="$2"
  local input=""
  if [[ -n "${default_val}" ]]; then
    read -re -p "${prompt_text} [默认: ${default_val}]: " input </dev/tty || return 1
    printf "%s" "${input:-${default_val}}"
  else
    read -re -p "${prompt_text}: " input </dev/tty || return 1
    printf "%s" "${input}"
  fi
}

find_free_random_port() {
  local exclude_port="${1:-}"
  local candidate=""
  local tries=0
  while (( tries < 50 )); do
    candidate=$(( 10000 + (RANDOM % 50000) ))
    if [[ "${candidate}" != "${exclude_port}" ]] && ! is_port_in_use "${candidate}"; then
      printf "%s" "${candidate}"
      return 0
    fi
    tries=$((tries + 1))
  done
  return 1
}

prompt_port() {
  local label="$1"
  local default_port="$2"
  local exclude_port="${3:-}"
  local port=""
  while true; do
    port="$(prompt_value "${label}" "${default_port}")" || return 1
    if ! is_valid_port "${port}"; then
      warn "端口号无效，请输入 1 ~ 65535 之间的数字。"
      continue
    fi
    if [[ -n "${exclude_port}" && "${port}" == "${exclude_port}" ]]; then
      warn "端口 ${port} 与已选端口重复。"
    elif ! is_port_in_use "${port}"; then
      printf "%s" "${port}"
      return 0
    else
      warn "端口 ${port} 当前已被其他进程占用。"
    fi

    printf "请选择处理方式：\n" >&2
    printf "  1) 自动分配一个可用随机端口（推荐）\n" >&2
    printf "  2) 手动重新指定端口\n" >&2
    local port_action
    port_action="$(prompt_value "请选择 (1 或 2)" "1")"
    if [[ "${port_action}" == "1" ]]; then
      local random_port
      if random_port="$(find_free_random_port "${exclude_port}")"; then
        success "已自动分配可用端口: ${random_port}" >&2
        printf "%s" "${random_port}"
        return 0
      fi
      warn "自动探测随机端口失败，请手动指定。"
    fi
  done
}

prompt_admin_user() {
  printf "\n初始管理员账号设置：\n" >&2
  printf "  1) 手动指定管理员账号（推荐，避免使用常见默认账号）\n" >&2
  printf "  2) 使用默认账号 %s\n" "${DEFAULT_ADMIN_USER}" >&2
  local choice
  choice="$(prompt_value "请选择 (1 或 2)" "1")"
  if [[ "${choice}" == "2" ]]; then
    printf "%s" "${DEFAULT_ADMIN_USER}"
    return 0
  fi
  local custom_user=""
  while true; do
    custom_user="$(prompt_value "请输入管理员账号（2~32 位字母/数字/下划线/短横线）" "")" || return 1
    if [[ "${custom_user}" =~ ^[A-Za-z0-9_-]{2,32}$ ]]; then
      printf "%s" "${custom_user}"
      return 0
    fi
    warn "账号格式不合法（长度需 2~32 位，仅限字母、数字、下划线、短横线）。"
  done
}

# 逐字符安全读取密码：同时兼容 ^H (\b) 与 DEL (\x7f) 退格键、Ctrl+U 清空、忽略方向键转义序列及控制字符
read_secret_tty() {
  local prompt_text="$1"
  local pass=""
  local ch=""
  local seq=""
  printf "%s" "${prompt_text}" >&2
  while IFS= read -rsn1 ch </dev/tty; do
    if [[ -z "${ch}" || "${ch}" == $'\r' || "${ch}" == $'\n' ]]; then
      break
    elif [[ "${ch}" == $'\x7f' || "${ch}" == $'\x08' ]]; then
      if (( ${#pass} > 0 )); then
        pass="${pass%?}"
        printf '\b \b' >&2
      fi
    elif [[ "${ch}" == $'\x15' ]]; then
      while (( ${#pass} > 0 )); do
        pass="${pass%?}"
        printf '\b \b' >&2
      done
    elif [[ "${ch}" == $'\x1b' ]]; then
      # 吞掉方向键等 ANSI 转义序列，避免把 [A/[D 写入密码
      if (( BASH_VERSINFO[0] >= 4 )); then
        IFS= read -rsn2 -t 0.05 seq </dev/tty || true
      else
        IFS= read -rsn2 -t 1 seq </dev/tty || true
      fi
    elif [[ "${ch}" == [[:cntrl:]] ]]; then
      continue
    else
      pass+="${ch}"
      printf '*' >&2
    fi
  done
  printf '\n' >&2
  printf "%s" "${pass}"
}

prompt_admin_password() {
  printf "\n初始管理员密码设置：\n" >&2
  printf "  1) 自动生成 16 位强随机密码（推荐）\n" >&2
  printf "  2) 手动指定管理员密码\n" >&2
  local choice
  choice="$(prompt_value "请选择 (1 或 2)" "1")"
  if [[ "${choice}" == "2" ]]; then
    local custom_pass=""
    while true; do
      custom_pass="$(read_secret_tty "请输入管理员密码（至少 8 位）: ")" || return 1
      if [[ "${custom_pass}" =~ [[:cntrl:]] ]]; then
        warn "密码包含不可见控制字符，请重新输入。"
        continue
      fi
      if (( ${#custom_pass} >= 8 )) && [[ "${custom_pass}" =~ [^[:space:]] ]]; then
        printf "%s" "${custom_pass}"
        return 0
      fi
      warn "密码长度至少需要 8 位，请重新输入。"
    done
  fi
  gen_random_password 16
}

# ======================== 生成编排与配置 ========================
write_compose_file() {
  local install_dir="$1"
  local vol_priv=""
  local vol_shared=""
  # 自动检测 SELinux Enforcing：单容器私有卷加 :Z，多容器共享卷加 :z，无需用户手动干预
  if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce 2>/dev/null || true)" == "Enforcing" ]]; then
    vol_priv=":Z"
    vol_shared=":z"
    info "检测到系统已启用 SELinux（Enforcing），已自动为挂载卷配置安全标签。"
  fi

  cat >"${install_dir}/docker-compose.yml" <<EOF
# HopFort 步哨 · 生产容器编排文件（由 install.sh 自动生成）
services:
  hopfort-pg:
    image: \${POSTGRES_IMAGE}
    container_name: hopfort-pg
    restart: unless-stopped
    environment:
      POSTGRES_USER: \${POSTGRES_USER}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
      POSTGRES_DB: \${POSTGRES_DB}
    volumes:
      - ./postgresql:/var/lib/postgresql/data${vol_priv}
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER} -d \${POSTGRES_DB}"]
      interval: 5s
      timeout: 5s
      retries: 15

  hopfort-guacd:
    image: \${GUACD_IMAGE}
    container_name: hopfort-guacd
    restart: unless-stopped
    volumes:
      - ./rdp-drive:/tmp${vol_shared}

  hopfort-server:
    image: \${HOPFORT_IMAGE}
    container_name: hopfort-server
    restart: unless-stopped
    depends_on:
      hopfort-pg:
        condition: service_healthy
      hopfort-guacd:
        condition: service_started
    ports:
      - "\${HOPFORT_WEB_PORT}:8443"
      - "\${HOPFORT_SSH_PORT}:2222"
    environment:
      HOPFORT_HTTP_ADDR: 0.0.0.0:8443
      HOPFORT_SSH_ADDR: 0.0.0.0:2222
      DATABASE_URL: postgres://\${POSTGRES_USER}:\${POSTGRES_PASSWORD}@hopfort-pg:5432/\${POSTGRES_DB}
      HOPFORT_MASTER_KEY: \${HOPFORT_MASTER_KEY}
      HOPFORT_JWT_SECRET: \${HOPFORT_JWT_SECRET}
      HOPFORT_GUACD_SOCK: tcp://hopfort-guacd:4822
      HOPFORT_RECORDING_DIR: /data/recordings
      HOPFORT_BACKUP_DIR: /data/backups
      HOPFORT_INIT_ADMIN_USER: \${HOPFORT_INIT_ADMIN_USER}
      HOPFORT_INIT_ADMIN_PASSWORD: \${HOPFORT_INIT_ADMIN_PASSWORD}
      RUST_LOG: \${RUST_LOG:-info,hopfort_server=info}
    volumes:
      - ./server:/data${vol_priv}
      - ./rdp-drive:/tmp${vol_shared}
EOF
}

wait_for_ready() {
  local web_port="$1"
  local deadline=$((SECONDS + 60)) body
  info "等待 HopFort 健康检查通过..."
  while (( SECONDS < deadline )); do
    if body="$(curl --noproxy '*' -fsS --max-time 2 "http://127.0.0.1:${web_port}/api/v1/health" 2>/dev/null)" &&
       [[ "$body" == *'"service":"hopfort-server"'* && "$body" == *'"status":"OK"'* ]]; then
      success "HopFort 服务已就绪！"
      return 0
    fi
    sleep 2
  done
  error "未通过健康检查。请在安装目录执行 ${COMPOSE_CMD[*]} logs hopfort-server。配置已保留，排查后可重新运行脚本选择恢复启动。"
  return 1
}

# 只读取脚本生成的简单字段，不将 Compose 环境文件当成 Shell 程序执行。
read_setting() {
  awk -v key="$2" 'index($0,key "=")==1 {value=substr($0,length(key)+2)} END {print value}' "$1/.env"
}

# 避免调用者的同名环境变量覆盖已保存的镜像、端口和密钥。
run_compose() (
  cd "$1" || exit 1
  shift
  unset HOPFORT_IMAGE POSTGRES_IMAGE GUACD_IMAGE HOPFORT_WEB_PORT HOPFORT_SSH_PORT
  unset POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB HOPFORT_MASTER_KEY HOPFORT_JWT_SECRET
  unset HOPFORT_INIT_ADMIN_USER HOPFORT_INIT_ADMIN_PASSWORD
  "${COMPOSE_CMD[@]}" -f docker-compose.yml "$@"
)


print_summary() {
  local install_dir="$1"
  local web_port="$2"
  local ssh_port="$3"
  local admin_user="$4"
  local admin_pass="$5"
  local show_pass="${6:-true}"
  local host_ip
  host_ip="$(detect_host_ip)"

  printf "\n"
  printf "${C_GREEN}${C_BOLD}============================================================${C_RESET}\n"
  printf "${C_GREEN}${C_BOLD}                 HopFort · 步哨 部署信息汇总                 ${C_RESET}\n"
  printf "${C_GREEN}${C_BOLD}============================================================${C_RESET}\n"
  printf "  ${C_BOLD}Web 面板地址 :${C_RESET}  ${C_CYAN}http://%s:%s${C_RESET}\n" "${host_ip}" "${web_port}"
  printf "  ${C_BOLD}本机回环地址 :${C_RESET}  http://127.0.0.1:%s\n" "${web_port}"
  printf "  ${C_BOLD}原生 SSH 网关:${C_RESET}  ssh %s@%s -p %s\n" "${admin_user}" "${host_ip}" "${ssh_port}"
  printf "  ${C_BOLD}管理员账号   :${C_RESET}  %s\n" "${admin_user}"
  if [[ "${show_pass}" == "true" ]]; then
    printf "  ${C_BOLD}初始密码     :${C_RESET}  ${C_YELLOW}%s${C_RESET}\n" "${admin_pass}"
  else
    printf "  ${C_BOLD}初始密码     :${C_RESET}  （以当前密码为准，%s/.env 仅保存初始值）\n" "${install_dir}"
  fi
  printf "  ${C_BOLD}安装数据目录 :${C_RESET}  %s\n" "${install_dir}"
  printf "  ${C_BOLD}配置文件路径 :${C_RESET}  %s/.env\n" "${install_dir}"
  printf "${C_GREEN}------------------------------------------------------------${C_RESET}\n"
  printf "  ${C_YELLOW}重要提示:${C_RESET}\n"
  printf "  1. 请妥善备份 ${C_BOLD}%s/.env${C_RESET} 中的 HOPFORT_MASTER_KEY，丢失将无法解密托管凭据。\n" "${install_dir}"
  printf "  2. 如服务器开启了防火墙 / 云安全组，请放行 TCP 端口 ${C_BOLD}%s${C_RESET} 和 ${C_BOLD}%s${C_RESET}。\n" "${web_port}" "${ssh_port}"
  printf "  3. 如需开启 Passkey，请前置 Nginx / Caddy 配置 HTTPS 域名访问。\n"
  if command -v hopfort >/dev/null 2>&1; then
    printf "  4. 随时在终端输入 ${C_BOLD}hopfort${C_RESET}（或 hopfort start / upgrade / restart / status / logs / uninstall）管理服务。\n"
  else
    printf "  4. 再次运行本脚本可随时执行「恢复启动 / 升级 / 重启 / 查看日志 / 卸载」。\n"
  fi
  printf "${C_GREEN}${C_BOLD}============================================================${C_RESET}\n\n"
}

owns_cli() {
  [[ -f /usr/local/bin/hopfort && ! -L /usr/local/bin/hopfort ]] &&
    grep -Fxq "$(printf 'export HOPFORT_INSTALL_DIR=%q' "$1")" /usr/local/bin/hopfort
}

register_global_cli() {
  local install_dir="$1"
  local self_path="${BASH_SOURCE[0]:-}"
  local ctl_script="${install_dir}/hopfort-ctl.sh"
  local bin_path="/usr/local/bin/hopfort"

  if [[ -n "${self_path}" && -f "${self_path}" ]]; then
    if [[ "$(cd "$(dirname "${self_path}")" && pwd)/$(basename "${self_path}")" != "${ctl_script}" ]]; then
      cp "${self_path}" "${ctl_script}"
      chmod +x "${ctl_script}"
    fi
  fi

  if [[ -f "${ctl_script}" && -w "/usr/local/bin" ]]; then
    if [[ -e "$bin_path" || -L "$bin_path" ]] && ! owns_cli "$install_dir"; then
      warn "已有其他全局命令，跳过注册。"
      return 0
    fi
    {
      printf '#!/usr/bin/env bash\n'
      printf '%s\n' 'if [[ "$EUID" -ne 0 && "$(uname -s)" == Linux ]]; then exec sudo /usr/local/bin/hopfort "$@"; fi'
      printf 'export HOPFORT_INSTALL_DIR=%q\n' "$install_dir"
      printf 'exec bash %q "$@"\n' "$ctl_script"
    } >"$bin_path"
    chmod 755 "${bin_path}"
    success "已注册全局管理命令: hopfort（随时输入 hopfort 即可升级 / 重启 / 查看状态 / 卸载）"
  fi
}

configure_firewall_if_active() {
  local web_port="$1"
  local ssh_port="$2"
  local fw_type=""

  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    fw_type="firewalld"
  elif command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    fw_type="ufw"
  else
    return 0
  fi

  printf "\n"
  local confirm_fw=""
  read -r -p "检测到系统防火墙 (${fw_type}) 正在运行，是否自动放行 TCP 端口 ${web_port} 和 ${ssh_port}？[Y/n]: " confirm_fw </dev/tty
  if [[ "${confirm_fw}" =~ ^[Nn]$ ]]; then
    info "已跳过防火墙放行，请稍后手动配置端口 ${web_port} 与 ${ssh_port}。"
    return 0
  fi

  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    warn "当前非 root 权限，无法自动修改防火墙规则，请手动执行："
    if [[ "${fw_type}" == "firewalld" ]]; then
      printf "  sudo firewall-cmd --permanent --add-port=%s/tcp --add-port=%s/tcp && sudo firewall-cmd --reload\n" "${web_port}" "${ssh_port}"
    else
      printf "  sudo ufw allow %s/tcp && sudo ufw allow %s/tcp\n" "${web_port}" "${ssh_port}"
    fi
    return 0
  fi

  if [[ "${fw_type}" == "firewalld" ]]; then
    firewall-cmd --permanent --add-port="${web_port}/tcp" >/dev/null
    firewall-cmd --permanent --add-port="${ssh_port}/tcp" >/dev/null
    firewall-cmd --reload >/dev/null
    success "已在 firewalld 中永久放行 TCP 端口 ${web_port} 与 ${ssh_port}。"
  else
    ufw allow "${web_port}/tcp" >/dev/null
    ufw allow "${ssh_port}/tcp" >/dev/null
    success "已在 ufw 中放行 TCP 端口 ${web_port} 与 ${ssh_port}。"
  fi
}

# ======================== 全新安装流程 ========================
do_fresh_install() {
  local install_dir="$1"

  info "即将开始全新部署 HopFort，按回车可直接采用默认配置："
  printf "\n"

  local web_port ssh_port admin_user admin_pass mirror_choice mirror_prefix pg_image guacd_image image
  web_port="$(prompt_port "Web 面板访问端口" "${DEFAULT_WEB_PORT}")"
  ssh_port="$(prompt_port "原生 SSH 网关端口" "${DEFAULT_SSH_PORT}" "${web_port}")"
  admin_user="$(prompt_admin_user)"
  admin_pass="$(prompt_admin_password)"

  printf "\n基础依赖镜像（PostgreSQL / guacd）加速源：\n"
  printf "  1) DaoCloud 镜像加速（%s，国内推荐）\n" "${MIRROR_DAOCLOUD}"
  printf "  2) 腾讯云容器镜像加速（%s，腾讯云内网极速）\n" "${MIRROR_TENCENT}"
  printf "  3) 毫秒镜像加速（%s，国内通用）\n" "${MIRROR_1MS}"
  printf "  4) 官方 Docker Hub（%s，海外服务器或已配加速）\n" "${MIRROR_DOCKERHUB}"
  printf "  5) 自定义镜像加速前缀（如企业 Harbor / 个人镜像库）\n"
  mirror_choice="$(prompt_value "请选择基础镜像源 (1 ~ 5)" "1")"
  case "${mirror_choice}" in
    2) mirror_prefix="${MIRROR_TENCENT}" ;;
    3) mirror_prefix="${MIRROR_1MS}" ;;
    4) mirror_prefix="${MIRROR_DOCKERHUB}" ;;
    5)
      mirror_prefix="$(prompt_value "请输入自定义镜像源前缀（例如 registry.example.com）" "${MIRROR_DAOCLOUD}")"
      mirror_prefix="${mirror_prefix%/}"
      ;;
    *) mirror_prefix="${MIRROR_DAOCLOUD}" ;;
  esac
  pg_image="${POSTGRES_IMAGE:-${mirror_prefix}/${POSTGRES_IMAGE_PATH}}"
  guacd_image="${GUACD_IMAGE:-${mirror_prefix}/${GUACD_IMAGE_PATH}}"

  for image in "$HOPFORT_IMAGE" "$pg_image" "$guacd_image"; do
    if [[ ! "$image" =~ ^[a-zA-Z0-9][a-zA-Z0-9./:@_-]*$ ]]; then
      error "无效的镜像名称，请检查镜像源。"
      return 1
    fi
  done
  printf "\n"
  info "正在初始化目录与安全密钥: ${install_dir}"
  mkdir "${install_dir}/postgresql"
  mkdir -p "${install_dir}/server/recordings" "${install_dir}/server/backups" "${install_dir}/rdp-drive"
  # hopfort-server 容器以 UID 10001 运行
  chown -R 10001:10001 "${install_dir}/server" 2>/dev/null || { error "无法设置数据目录属主 10001:10001"; return 1; }
  chmod 1777 "${install_dir}/rdp-drive"

  local master_key jwt_secret pg_pass
  master_key="$(gen_random_base64_32)"
  jwt_secret="$(gen_random_base64_32)"
  pg_pass="$(gen_random_password 24)"

  # Compose 双引号值中转义反斜杠、双引号与变量插值符号。
  local escaped_pass
  escaped_pass=${admin_pass//\\/\\\\}
  escaped_pass=${escaped_pass//\"/\\\"}
  escaped_pass=${escaped_pass//\$/\$\$}
  cat >"${install_dir}/.env" <<EOF
# HopFort 步哨 · 环境配置（请妥善保管 HOPFORT_MASTER_KEY）
HOPFORT_IMAGE=${HOPFORT_IMAGE}
POSTGRES_IMAGE=${pg_image}
GUACD_IMAGE=${guacd_image}

HOPFORT_WEB_PORT=${web_port}
HOPFORT_SSH_PORT=${ssh_port}

POSTGRES_USER=hopfort
POSTGRES_PASSWORD=${pg_pass}
POSTGRES_DB=hopfort

HOPFORT_MASTER_KEY=${master_key}
HOPFORT_JWT_SECRET=${jwt_secret}

HOPFORT_INIT_ADMIN_USER=${admin_user}
HOPFORT_INIT_ADMIN_PASSWORD="${escaped_pass}"
RUST_LOG=info,hopfort_server=info
EOF
  chmod 600 "${install_dir}/.env"

  write_compose_file "${install_dir}"
  touch "${install_dir}/.hopfort-install"
  success "配置文件与 docker-compose.yml 生成完成"

  info "正在拉取容器镜像（HopFort 主镜像来自阿里云仓库）..."
  run_compose "$install_dir" pull

  info "正在启动 HopFort 全套服务..."
  run_compose "$install_dir" up -d

  wait_for_ready "${web_port}"
  configure_firewall_if_active "${web_port}" "${ssh_port}"
  register_global_cli "${install_dir}"
  print_summary "${install_dir}" "${web_port}" "${ssh_port}" "${admin_user}" "${admin_pass}" "true"
}

# ======================== 已安装管理菜单 ========================
do_manage_existing() {
  local install_dir="$1"
  local subcmd="${2:-}"
  local web_port ssh_port admin_user required
  for required in HOPFORT_MASTER_KEY HOPFORT_JWT_SECRET POSTGRES_PASSWORD HOPFORT_IMAGE; do
    if [[ -z "$(read_setting "$install_dir" "$required")" ]]; then
      error "缺少 $required，请恢复原有配置。"
      return 1
    fi
  done
  web_port="$(read_setting "$install_dir" HOPFORT_WEB_PORT)"
  ssh_port="$(read_setting "$install_dir" HOPFORT_SSH_PORT)"
  admin_user="$(read_setting "$install_dir" HOPFORT_INIT_ADMIN_USER)"
  if ! is_valid_port "$web_port" || ! is_valid_port "$ssh_port" ||
     [[ -z "$admin_user" ]] ||
     ! grep -q '^# HopFort 步哨 · 生产容器编排文件' "$install_dir/docker-compose.yml"; then
    error "目录并非完整的脚本部署，已停止。请核对 .env 和 docker-compose.yml。"
    return 1
  fi

  local choice=""
  case "${subcmd}" in
    upgrade|update) choice="1" ;;
    restart)        choice="2" ;;
    start)          choice="6" ;;
    status|info)    choice="3" ;;
    logs|log)       choice="4" ;;
    uninstall)      choice="5" ;;
    "")
      printf "${C_YELLOW}检测到 ${install_dir} 已存在 HopFort 部署，请选择操作：${C_RESET}\n"
      printf "  1) 拉取配置的 HopFort 镜像并重建主服务\n"
      printf "  2) 重启全部服务\n"
      printf "  3) 查看当前运行状态与访问信息\n"
      printf "  4) 查看 hopfort-server 最近 50 行日志\n"
      printf "  5) 卸载 HopFort 容器（可选是否删除数据）\n"
      printf "  6) 创建缺失的容器并恢复启动（保留原配置）\n"
      printf "  0) 退出\n\n"
      choice="$(prompt_value "请输入选项编号" "0")"
      ;;
    *)
      printf "用法: hopfort [start | upgrade | restart | status | logs | uninstall]\n"
      exit 1
      ;;
  esac

  case "${choice}" in
    1)
      info "正在拉取 .env 指定的 HopFort 镜像"
      run_compose "$install_dir" pull hopfort-server
      info "正在重建 hopfort-server 容器..."
      run_compose "$install_dir" up -d --no-deps --force-recreate hopfort-server
      wait_for_ready "$web_port"
      print_summary "${install_dir}" "$web_port" "$ssh_port" "$admin_user" "" "false"
      ;;
    2)
      info "正在重启 HopFort 服务..."
      run_compose "$install_dir" restart
      wait_for_ready "$web_port"
      success "重启完成。"
      ;;
    3)
      run_compose "$install_dir" ps
      print_summary "${install_dir}" "$web_port" "$ssh_port" "$admin_user" "" "false"
      ;;
    4)
      run_compose "$install_dir" logs --tail 50 hopfort-server
      ;;
    5)
      local confirm_del purge_data
      read -r -p "确认停止并删除 HopFort 容器？输入 yes 确认（不区分大小写）: " confirm_del </dev/tty
      case "${confirm_del}" in
        [Yy][Ee][Ss]) ;;
        *)
          info "已取消卸载。"
          exit 0
          ;;
      esac
      run_compose "$install_dir" down
      success "HopFort 容器已停止并移除。"
      if owns_cli "$install_dir" && [[ -w /usr/local/bin ]]; then
        rm -f /usr/local/bin/hopfort
      fi
      read -r -p "是否同时永久删除数据目录 ${install_dir}（含数据库与录像）？[y/N]: " purge_data </dev/tty
      if [[ "${purge_data}" =~ ^[Yy]$ ]]; then
        if [[ ! -f "$install_dir/.hopfort-install" ]]; then
          warn "未发现安装标记，保留目录，请手动核对。"
          return 1
        fi
        rm -rf -- "$install_dir"/{postgresql,server,rdp-drive}
        rm -f -- "$install_dir"/{.env,docker-compose.yml,hopfort-ctl.sh,.hopfort-install}
        warn "已删除 HopFort 数据与配置，其他文件保留。"
      else
        info "数据目录 ${install_dir} 已完整保留。"
      fi
      ;;
    6)
      run_compose "$install_dir" up -d
      wait_for_ready "$web_port"
      register_global_cli "$install_dir"
      print_summary "$install_dir" "$web_port" "$ssh_port" "$admin_user" "" "false"
      ;;
    0)
      exit 0
      ;;
    *)
      warn "无效选项: ${choice}"
      exit 1
      ;;
  esac
}

# ======================== 权限检测与自动提权 ========================
ensure_root() {
  if [[ "$(uname -s)" != "Linux" ]]; then
    return 0
  fi
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    return 0
  fi

  warn "部署与管理 HopFort 需要 root 权限（用于创建数据目录、操作容器、放行防火墙及注册 hopfort 命令）。"
  local self_path="${BASH_SOURCE[0]:-}"
  if command -v sudo >/dev/null 2>&1 && [[ -n "${self_path}" && -f "${self_path}" ]]; then
    info "正在尝试通过 sudo 自动提权运行..."
    exec sudo -E bash "${self_path}" "$@"
  fi

  error "请切换至 root 用户，或使用 sudo bash install.sh 重新运行。"
  exit 1
}

# ======================== 主入口 ========================
main() {
  ensure_root "$@"
  local subcmd="${1:-}"
  case "$subcmd" in
    ""|start|upgrade|update|restart|status|info|logs|log|uninstall) ;;
    *) error "未知命令: $subcmd"; return 1 ;;
  esac
  if ! command -v curl >/dev/null && [[ "$subcmd" != status && "$subcmd" != info && "$subcmd" != log && "$subcmd" != logs && "$subcmd" != uninstall ]]; then
    error "请先安装 curl，以便执行服务健康检查。"
    return 1
  fi
  print_banner

  local install_dir=""
  if [[ -n "${HOPFORT_INSTALL_DIR:-}" ]]; then
    install_dir="${HOPFORT_INSTALL_DIR%/}"
  else
    install_dir="$(prompt_value "请输入 HopFort 安装与数据目录" "${DEFAULT_INSTALL_DIR}")"
    install_dir="${install_dir%/}"
  fi

  if [[ "$install_dir" != /* || "$install_dir" == *$'\n'* ]]; then
    error "请使用绝对安装路径。"
    return 1
  fi
  if [[ -n "$subcmd" && ! -d "$install_dir" ]]; then
    error "未找到安装目录，管理命令不会触发新安装。"
    return 1
  fi
  mkdir -p -m 700 -- "$install_dir"
  install_dir="$(cd "$install_dir" && pwd -P)"
  if [[ "$install_dir" == / ]]; then
    error "安装目录不能是根目录。"
    return 1
  fi
  local existing
  existing="$(ls -A "$install_dir")"
  if [[ -f "$install_dir/.env" && -f "$install_dir/docker-compose.yml" ]]; then
    detect_runtime
    do_manage_existing "$install_dir" "$subcmd"
  elif [[ -n "$subcmd" || -n "$existing" ]]; then
    error "缺少完整配置。请恢复原有 .env 和 docker-compose.yml，或选择空目录进行新安装。"
    return 1
  else
    detect_runtime
    umask 077
    do_fresh_install "$install_dir"
  fi
}

main "$@"

