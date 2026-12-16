#!/bin/bash

load_node_env() {
  if [ "$OS" = "Mac" ]; then
    export PATH="$HOME/node/bin:$PATH"
  else
    export NVM_DIR="${NVM_DIR}"
    [ -s "${NVM_DIR}/nvm.sh" ] && \. "${NVM_DIR}/nvm.sh"
  fi
}

fetch_latest_commit() {
  local api_response
  api_response=$(download_stdout "https://api.github.com/repos/${REPO}/commits/${BRANCH}" 2>&1 | tee /tmp/api_response.log)
  if grep -q '"message"[[:space:]]*:[[:space:]]*"API rate limit exceeded"' <<< "$api_response"; then
    log_error "GitHub API rate limit exceeded. Please wait a while before trying again." 1
  fi
  local latest_commit
  latest_commit=$(echo "$api_response" | awk -F'[/"]' '/"html_url": ".*\/commit\// {print $(NF-1); exit}')
  if [ -z "$latest_commit" ]; then
    log_error "Could not retrieve latest version from GitHub. Upgrade check failed. Aborting." 1
  fi
  echo "$latest_commit"
}

download_and_extract_pub() {
  local repo_url="$1"
  local extract_dir="$2"
  local tarball="$USER_HOME/lightning_pub.tar.gz"

  download "$repo_url" "$tarball" > /dev/null 2>&1 || {
    log "${PRIMARY_COLOR}Failed to download Lightning.Pub.${RESET_COLOR}"
    return 1
  }

  tar -xzf "$tarball" -C "$extract_dir" --strip-components=1 > /dev/null 2>&1 || {
    log "${PRIMARY_COLOR}Failed to extract Lightning.Pub.${RESET_COLOR}"
    rm -f "$tarball"
    return 1
  }
  rm -f "$tarball"
}

stop_pub_service() {
  was_running=false
  if [ "$SYSTEMCTL_CMD" = "systemctl --user" ] && systemctl --user is-active --quiet lightning_pub 2>/dev/null; then
    log "Stopping Lightning.Pub service before upgrade..."
    systemctl --user stop lightning_pub
    was_running=true
  elif [ "$SYSTEMCTL_CMD" = "systemctl" ] && systemctl is-active --quiet lightning_pub 2>/dev/null; then
    log "Stopping Lightning.Pub service before upgrade..."
    systemctl stop lightning_pub
    was_running=true
  fi
}

install_npm_deps() {
  load_node_env
  cd "$INSTALL_DIR"

  log "${PRIMARY_COLOR}Installing${RESET_COLOR} npm dependencies..."
  # Older npm versions ignore allowScripts. Only run our verified SQLite installer.
  { npm ci --omit=dev --omit=optional --ignore-scripts &&
    node scripts/install-sqlite.js; } > npm_install.log 2>&1
  local npm_exit_code=$?

  if [ $npm_exit_code -ne 0 ]; then
    log "${PRIMARY_COLOR}Failed to install npm dependencies. Error details:${RESET_COLOR}"
    tail -n 20 npm_install.log | while IFS= read -r line; do
      log "  $line"
    done
    log "${PRIMARY_COLOR}Full log available in $INSTALL_DIR/npm_install.log${RESET_COLOR}"
    return 1
  fi
  return 0
}

restore_user_data() {
  local backup_dir="$1"
  log "Restoring user data..."
  cp "$backup_dir"/*.sqlite* "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/.env "$INSTALL_DIR/" 2>/dev/null || true
  cp -r "$backup_dir"/logs "$INSTALL_DIR/" 2>/dev/null || true
  cp -r "$backup_dir"/metric_cache "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/.jwt_secret "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/.wallet_secret "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/.wallet_password "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/.installed_commit "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/admin.npub "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/app.nprofile "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/admin.connect "$INSTALL_DIR/" 2>/dev/null || true
  cp "$backup_dir"/admin.enroll "$INSTALL_DIR/" 2>/dev/null || true

  # Ensure correct ownership post-restore (fixes potential mismatches)
  chown -R "$USER_NAME:$USER_NAME" "$INSTALL_DIR/" 2>/dev/null || true
  # Secure DB and secret files
  chmod 600 "$INSTALL_DIR"/*.sqlite* 2>/dev/null || true
  chmod 600 "$INSTALL_DIR/.jwt_secret" 2>/dev/null || true
  chmod 600 "$INSTALL_DIR/.wallet_secret" 2>/dev/null || true
  chmod 600 "$INSTALL_DIR/.wallet_password" 2>/dev/null || true
  chmod 600 "$INSTALL_DIR/admin.connect" 2>/dev/null || true
  chmod 600 "$INSTALL_DIR/admin.enroll" 2>/dev/null || true
  # Ensure log/metric dirs are writable (dirs need execute for traversal)
  chmod 755 "$INSTALL_DIR/logs" 2>/dev/null || true
  chmod 755 "$INSTALL_DIR/logs/"*/ 2>/dev/null || true
  chmod 755 "$INSTALL_DIR/metric_cache" 2>/dev/null || true
}

install_lightning_pub() {
  local REPO_URL="$1"
  # Defined exit codes for this function:
  # 0: Fresh install success (triggers service start)
  # 100: Upgrade success (triggers service restart)
  # 2: No-op (already up-to-date, skip services)
  # Other: Error
  local upgrade_status=0
  local BACKUP_DIR=""
  local LATEST_COMMIT=""
  local was_running=false

  if [ -z "$REPO_URL" ]; then
    log "REPO_URL missing"
    return 1
  fi

  USER_HOME=$HOME
  USER_NAME=$(whoami)

  # Decide flow based on whether a valid previous installation exists.
  if [ -f "$INSTALL_DIR/.installed_commit" ] || [ -f "$INSTALL_DIR/db.sqlite" ]; then
    # --- UPGRADE PATH ---
    log "Existing ${SECONDARY_COLOR}Lightning.Pub${RESET_COLOR} installation found. Checking for updates..."

    LATEST_COMMIT=$(fetch_latest_commit)
    local CURRENT_COMMIT
    CURRENT_COMMIT=$(cat "$INSTALL_DIR/.installed_commit" 2>/dev/null | head -c 40)

    if [ "$CURRENT_COMMIT" = "$LATEST_COMMIT" ]; then
      if [ "${NODE_UPGRADED:-false}" != "true" ]; then
        log "${SECONDARY_COLOR}Lightning.Pub${RESET_COLOR} is already at the latest commit. No update needed."
        return 2
      fi
      log "Node.js was updated; refreshing ${SECONDARY_COLOR}Lightning.Pub${RESET_COLOR} dependencies..."
      stop_pub_service
      install_npm_deps || return 1
      return 100
    fi

    log "${PRIMARY_COLOR}Upgrading${RESET_COLOR} ${SECONDARY_COLOR}Lightning.Pub${RESET_COLOR} installation..."
    upgrade_status=100

    local EXTRACT_DIR=$(mktemp -d)
    download_and_extract_pub "$REPO_URL" "$EXTRACT_DIR" || {
      rm -rf "$EXTRACT_DIR"
      return 1
    }

    # Stop the service if running to avoid rug-pull during backup and file replacement
    stop_pub_service

    log "Backing up user data before upgrade..."
    BACKUP_DIR=$(mktemp -d)
    mv "$INSTALL_DIR" "$BACKUP_DIR"
    BACKUP_DIR="$BACKUP_DIR/$(basename "$INSTALL_DIR")"

    log "Installing latest version..."
    mv "$EXTRACT_DIR" "$INSTALL_DIR"

  elif [ -d "$INSTALL_DIR" ]; then
    # --- CONFLICT/UNSAFE PATH ---
    # This handles the case where the directory exists but is not a valid install (e.g., a git clone).
    log_error "Directory '$INSTALL_DIR' already exists but does not appear to be a valid installation. For your safety, please manually back up and remove this directory, then run the installer again." 1

  else
    # --- FRESH INSTALL PATH ---
    # This path is only taken if the ~/lightning_pub directory does not exist.
    log "${PRIMARY_COLOR}Installing${RESET_COLOR} ${SECONDARY_COLOR}Lightning.Pub${RESET_COLOR}..."
    upgrade_status=0

    local EXTRACT_DIR=$(mktemp -d)
    download_and_extract_pub "$REPO_URL" "$EXTRACT_DIR" || {
      rm -rf "$EXTRACT_DIR"
      return 1
    }

    mkdir -p "$(dirname "$INSTALL_DIR")"
    mv "$EXTRACT_DIR" "$INSTALL_DIR"
  fi

  if ! install_npm_deps; then
    if [ -n "$BACKUP_DIR" ]; then
      log "Restoring previous installation due to upgrade failure..."
      rm -rf "$INSTALL_DIR"
      mv "$BACKUP_DIR" "$INSTALL_DIR"
      if [ "$was_running" = true ]; then
        log "Restarting Lightning.Pub service after restore."
        $SYSTEMCTL_CMD start lightning_pub
      fi
    else
      rm -rf "$INSTALL_DIR"
    fi
    return 1
  fi

  if [ "$upgrade_status" -eq 100 ]; then
    restore_user_data "$BACKUP_DIR"
  fi

  # Store the commit hash for future update checks
  # Note: LATEST_COMMIT will be empty on a fresh install, which is fine.
  # The file will be created, and the next run will be an upgrade.
  if [ -n "$LATEST_COMMIT" ]; then
    echo "$LATEST_COMMIT" > "$INSTALL_DIR/.installed_commit"
  else
    touch "$INSTALL_DIR/.installed_commit"
  fi

  rm -rf "$BACKUP_DIR" 2>/dev/null || true

  return $upgrade_status
}
