#!/bin/bash

version_gte() {
  local IFS=.
  local i
  local -a have=($1) need=($2)
  for i in 0 1 2; do
    local h=${have[i]:-0}
    local n=${need[i]:-0}
    if (( h > n )); then return 0; fi
    if (( h < n )); then return 1; fi
  done
  return 0
}

node_meets_requirements() {
  local node_bin="${1:-node}"
  local version
  version=$("$node_bin" -v 2>/dev/null | sed 's/^v//; s/-.*//') || return 1
  [ -n "$version" ] || return 1
  [[ "$version" == "${NODE_MAJOR}."* ]] || return 1
  version_gte "$version" "$MINIMUM_VERSION" || return 1
  "$node_bin" -e "process.exit(typeof require('node:crypto').argon2 === 'function' ? 0 : 1)" 2>/dev/null
}

install_nodejs() {
  USER_HOME=$HOME
  NODE_MAJOR="24"
  MINIMUM_VERSION="24.7.0"
  export NODE_UPGRADED=false
  
  log "${PRIMARY_COLOR}Checking${RESET_COLOR} for Node.js..."

  if [ "$OS" = "Mac" ]; then
    install_nodejs_mac
  else
    install_nodejs_linux
  fi
}

install_nodejs_mac() {
  local NODE_BIN="$USER_HOME/node/bin/node"
  
  # Check if node exists and meets minimum version + built-in Argon2
  if [ -x "$NODE_BIN" ]; then
    if node_meets_requirements "$NODE_BIN"; then
      log "Node.js is already installed and meets the minimum version requirement."
      return 0
    fi
    log "${PRIMARY_COLOR}Updating${RESET_COLOR} Node.js to v${NODE_MAJOR} LTS..."
  fi

  # Get latest Node 24 LTS version from Node.js
  local node_tmp=$(mktemp)
  download_stdout "https://nodejs.org/dist/index.json" > "$node_tmp"
  local lts_version=$(grep -o "\"version\":\"v${NODE_MAJOR}\\.[0-9.]*\"[^}]*\"lts\":\"[A-Za-z]*\"" "$node_tmp" | grep -v '"lts":false' | head -1 | awk -F'"' '{print $4}')
  rm -f "$node_tmp"
  
  if [ -z "$lts_version" ]; then
    log "Failed to fetch Node.js v${NODE_MAJOR} LTS version."
    return 1
  fi
  
  log "${PRIMARY_COLOR}Installing${RESET_COLOR} Node.js ${lts_version}..."
  
  local node_arch="x64"
  [ "$ARCH" = "arm64" ] && node_arch="arm64"
  
  local node_url="https://nodejs.org/dist/${lts_version}/node-${lts_version}-darwin-${node_arch}.tar.gz"
  local node_tar="$USER_HOME/node.tar.gz"
  
  download "$node_url" "$node_tar" || {
    log "Failed to download Node.js."
    return 1
  }
  
  # Extract to ~/node
  rm -rf "$USER_HOME/node"
  mkdir -p "$USER_HOME/node"
  tar -xzf "$node_tar" -C "$USER_HOME/node" --strip-components=1 || {
    log "Failed to extract Node.js."
    rm -f "$node_tar"
    return 1
  }
  rm -f "$node_tar"
  
  # Add to PATH for current session
  export PATH="$USER_HOME/node/bin:$PATH"
  
  # Add to shell profile if not already there
  local shell_profile="$USER_HOME/.zshrc"
  [ -f "$USER_HOME/.bash_profile" ] && shell_profile="$USER_HOME/.bash_profile"
  
  if ! grep -q 'node/bin' "$shell_profile" 2>/dev/null; then
    echo 'export PATH="$HOME/node/bin:$PATH"' >> "$shell_profile"
  fi
  
  if ! node_meets_requirements "$NODE_BIN"; then
    log "Installed Node.js does not meet minimum requirement (v${NODE_MAJOR} >= ${MINIMUM_VERSION} with Argon2)."
    return 1
  fi

  export NODE_UPGRADED=true
  log "Node.js ${lts_version} installation completed."
  return 0
}

install_nodejs_linux() {
  export NVM_DIR="$USER_HOME/.nvm"
  
  # Check for snap curl which cannot access hidden folders, nvm falls back to wget if curl is not installed
  if snap list 2>/dev/null | grep -q "^curl "; then
    log "ERROR: Snap curl detected"
    log ""
    log "Snap curl cannot access hidden folders needed for Node.js installation."
    log "Please remove snap curl and install native curl:"
    log "  sudo snap remove curl"
    log "  sudo apt install curl"
    log ""
    exit 1
  fi
  
  # Load nvm if it already exists
  [ -s "${NVM_DIR}/nvm.sh" ] && \. "${NVM_DIR}/nvm.sh"

  if ! command -v nvm &> /dev/null; then
    NVM_VERSION=$(get_latest_release_tag "nvm-sh/nvm")
    if [ -z "$NVM_VERSION" ]; then
      log "Failed to fetch latest NVM version."
      return 1
    fi
    log "Installing NVM ${NVM_VERSION}..."
    download_stdout "https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh" | bash > /dev/null 2>&1
    [ -s "${NVM_DIR}/nvm.sh" ] && \. "${NVM_DIR}/nvm.sh"
  fi

  if ! command -v nvm &> /dev/null; then
    log "NVM installation failed."
    return 1
  fi

  if command -v node &> /dev/null; then
    if node_meets_requirements node; then
      log "Node.js is already installed and meets the minimum version requirement."
      return 0
    else
      log "${PRIMARY_COLOR}Updating${RESET_COLOR} Node.js to v${NODE_MAJOR} LTS..."
    fi
  else
    log "Node.js is not installed. ${PRIMARY_COLOR}Installing Node.js v${NODE_MAJOR} LTS...${RESET_COLOR}"
  fi

  local nvm_log=$(mktemp)
  if ! nvm install "$NODE_MAJOR" > "$nvm_log" 2>&1; then
    log "${PRIMARY_COLOR}Failed to install Node.js. Error details:${RESET_COLOR}"
    tail -n 20 "$nvm_log" | while IFS= read -r line; do
      log "  $line"
    done
    rm -f "$nvm_log"
    return 1
  fi
  rm -f "$nvm_log"

  local installed_version
  installed_version=$(nvm current 2>/dev/null)
  if [ -n "$installed_version" ] && [ "$installed_version" != "none" ] && [ "$installed_version" != "system" ]; then
    nvm alias default "$installed_version" > /dev/null 2>&1 || true
    nvm use default > /dev/null 2>&1 || true
  fi

  if ! node_meets_requirements node; then
    log "${PRIMARY_COLOR}Installed Node.js does not meet minimum requirement (v${NODE_MAJOR} >= ${MINIMUM_VERSION} with Argon2).${RESET_COLOR}"
    return 1
  fi

  export NODE_UPGRADED=true
  log "Node.js ${installed_version} installation completed."
  return 0
}