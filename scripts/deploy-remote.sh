#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="nostr-blog"
SERVICE_NAME="nostr-blog"
INSTALL_DIR="/var/www/nostr-blog"
SERVICE_USER="www-data"
SERVICE_GROUP="www-data"
PORT="4321"
PROXY_MODE="auto"
DOMAIN=""
CADDY_EMAIL=""
NPUB=""
NPUBS=()
MULTIUSER=false
ADMIN_NPUB=""
SSH_PORT="22"
DRY_RUN=false
SKIP_BUILD=false
SSH_TARGET=""
SSH_LOGIN_USER=""
SSH_CONTROL_PATH="${TMPDIR:-/tmp}/nostr-blog-ssh-%C"
REMOTE_STAGE_DIR="/tmp/${SERVICE_NAME}-deploy"
TOTAL_STEPS=3
CURRENT_STEP=0
CURRENT_STEP_LABEL=""
TTY_AVAILABLE=false
USE_COLOR=false
SPINNER_PID=""
SPINNER_LABEL=""
SPINNER_RUNNING=false

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE_SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"

log() {
	printf '[deploy] %s\n' "$*"
}

warn() {
	printf '[deploy] warning: %s\n' "$*" >&2
}

die() {
	printf '[deploy] error: %s\n' "$*" >&2
	exit 1
}

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
	USE_COLOR=true
fi

if [[ "$USE_COLOR" == true ]]; then
	C_RESET=$'\033[0m'
	C_BOLD=$'\033[1m'
	C_DIM=$'\033[2m'
	C_RED=$'\033[31m'
	C_GREEN=$'\033[32m'
	C_YELLOW=$'\033[33m'
	C_BLUE=$'\033[34m'
	C_CYAN=$'\033[36m'
else
	C_RESET=''
	C_BOLD=''
	C_DIM=''
	C_RED=''
	C_GREEN=''
	C_YELLOW=''
	C_BLUE=''
	C_CYAN=''
fi

paint() {
	local color="$1"
	shift
	printf '%s%s%s' "$color" "$*" "$C_RESET"
}

status_good() { paint "$C_GREEN" "$*"; }
status_bad() { paint "$C_RED" "$*"; }
status_warn() { paint "$C_YELLOW" "$*"; }
status_info() { paint "$C_CYAN" "$*"; }

hr() {
	local width="${1:-72}"
	printf '%*s\n' "$width" '' | tr ' ' '-'
}

panel_line() {
	local text="$1"
	printf '| %-*s |\n' 68 "${text:0:68}"
}

render_header() {
	local proxy_display="$PROXY_MODE"
	if [[ "$PROXY_MODE" == "auto" && -n "$proxy_mode_resolved" ]]; then
		proxy_display="auto -> ${proxy_mode_resolved}"
	fi

	printf '\n'
	hr
	panel_line "$(status_info "nostr-blog deploy installer")"
	hr
	panel_line "target   : ${SSH_TARGET}"
	panel_line "install  : ${INSTALL_DIR}"
	panel_line "service  : ${SERVICE_NAME}"
	panel_line "port     : ${PORT}"
	panel_line "proxy    : ${proxy_display}"
	panel_line "domain   : ${DOMAIN:-<none>}"
	panel_line "multiuser: ${MULTIUSER}"
	if [[ "$MULTIUSER" == true ]]; then
		panel_line "npubs    : ${NPUBS[*]:-<none>}"
	else
		panel_line "npub     : ${NPUB:-<setup UI>}"
	fi
	panel_line "admin    : ${ADMIN_NPUB:-<first author>}"
		panel_line "build    : $([[ "$SKIP_BUILD" == true ]] && printf 'skip local build' || printf 'npm ci + npm run build:server')"
	panel_line "tty      : $([[ "$TTY_AVAILABLE" == true ]] && printf 'interactive' || printf 'non-interactive')"
	hr
	printf '\n'
}

spinner_start() {
	local label="$1"
	SPINNER_LABEL="$label"
	SPINNER_RUNNING=true
	if [[ "$USE_COLOR" != true ]]; then
		return 0
	fi

	(
		local frames=('|' '/' '-' '\\')
		local i=0
		while :; do
			printf '\r%s %s' "$(status_info "${frames[i % 4]}")" "$SPINNER_LABEL" >&2
			i=$((i + 1))
			sleep 0.1
		done
	) &
	SPINNER_PID=$!
}

spinner_stop() {
	local result="${1:-0}"
	SPINNER_RUNNING=false
	if [[ -n "$SPINNER_PID" ]]; then
		kill "$SPINNER_PID" 2>/dev/null || true
		wait "$SPINNER_PID" 2>/dev/null || true
		SPINNER_PID=""
	fi
	if [[ "$USE_COLOR" == true ]]; then
		printf '\r%*s\r' 120 '' >&2
	fi
	if [[ "$result" == 0 ]]; then
		printf '%s %s\n' "$(status_good '[ok]')" "$SPINNER_LABEL"
	else
		printf '%s %s\n' "$(status_bad '[fail]')" "$SPINNER_LABEL"
	fi
	SPINNER_LABEL=""
}

run_spinner() {
	local label="$1"
	shift
	if [[ "$USE_COLOR" != true ]]; then
		"$@"
		return
	fi

	spinner_start "$label"
	if "$@"; then
		spinner_stop 0
	else
		local rc=$?
		spinner_stop "$rc"
		return "$rc"
	fi
}

step_begin() {
	CURRENT_STEP=$((CURRENT_STEP + 1))
	CURRENT_STEP_LABEL="$1"
	printf '\n%s [%d/%d] %s\n' "$(status_info '>>>')" "$CURRENT_STEP" "$TOTAL_STEPS" "$CURRENT_STEP_LABEL"
}

step_done() {
	printf '%s [%d/%d] %s\n' "$(status_good '[ok]')" "$CURRENT_STEP" "$TOTAL_STEPS" "$CURRENT_STEP_LABEL"
	CURRENT_STEP_LABEL=""
}

on_error() {
	local exit_code="$1"
	local line_no="$2"
	if [[ -n "$CURRENT_STEP_LABEL" ]]; then
		printf '\n%s [%d/%d] %s\n' "$(status_bad '[fail]')" "$CURRENT_STEP" "$TOTAL_STEPS" "$CURRENT_STEP_LABEL" >&2
	fi
	printf '%s command failed at line %s (exit %s)\n' "$(status_bad '[deploy] error:')" "$line_no" "$exit_code" >&2
}

usage() {
	cat <<'EOF'
Usage:
  scripts/deploy-remote.sh --host user@server [options]

Options:
  --host <user@host>       SSH target for the remote server
  --port <port>            App port on the remote host (default: 4321)
  --install-dir <path>     Remote install path (default: /var/www/nostr-blog)
  --service-user <user>    Systemd service user (default: www-data)
  --service-group <group>  Systemd service group (default: www-data)
  --proxy auto|caddy|nginx|none  Reverse proxy mode (default: auto)
  --domain <hostname>      Reverse proxy hostname (required for caddy/nginx)
  --caddy-email <email>    Caddy ACME contact email
  --npub <npub>             Nostr npub to pre-configure (can repeat for multi-user)
  --admin-npub <npub>       Admin npub (auto-grants admin access via NIP-07)
  --multiuser              Enable multi-author mode (accepts multiple --npub)
  --ssh-port <port>        SSH port (default: 22)
  --skip-build             Skip the local build step
  --dry-run                Print actions without executing them
  -h, --help               Show this help

Environment overrides:
  NOSTR_BLOG_SSH_TARGET, NOSTR_BLOG_PORT, NOSTR_BLOG_INSTALL_DIR,
  NOSTR_BLOG_SERVICE_USER, NOSTR_BLOG_SERVICE_GROUP, NOSTR_BLOG_PROXY,
  NOSTR_BLOG_DOMAIN, NOSTR_BLOG_CADDY_EMAIL, NOSTR_BLOG_SSH_PORT,
  NOSTR_BLOG_NPUB, NOSTR_BLOG_ADMIN_NPUB, NOSTR_BLOG_MULTIUSER, NOSTR_BLOG_DRY_RUN, NOSTR_BLOG_SKIP_BUILD
EOF
}

is_true() {
	case "${1,,}" in
		1|true|yes|on) return 0 ;;
		*) return 1 ;;
	esac
}

run_local() {
	if [[ "$DRY_RUN" == true ]]; then
		printf '[dry-run] '
		printf '%q ' "$@"
		printf '\n'
		return 0
	fi
	"$@"
}

open_ssh_master() {
	if [[ "$DRY_RUN" == true ]]; then
		printf '[dry-run] ssh -MNf -p %s %s\n' "$SSH_PORT" "$SSH_TARGET"
		return 0
	fi
	local attempt
	for attempt in $(seq 1 3); do
		# First verify the connection works (foreground, simple command).
		if ! ssh -p "$SSH_PORT" -o "ConnectTimeout=10" \
			"$SSH_TARGET" true 2>/dev/null; then
			warn "ssh connection attempt ${attempt} failed, retrying..."
			sleep 2
			continue
		fi
		# Now background the master connection for subsequent commands.
		ssh -MNf -p "$SSH_PORT" \
			-o "ControlMaster=auto" \
			-o "ControlPersist=10m" \
			-o "ControlPath=${SSH_CONTROL_PATH}" \
			"$SSH_TARGET" 2>/dev/null || true
		return 0
	done
	die "ssh connection to ${SSH_TARGET} failed after 3 attempts"
}

patch_site_url() {
	local config_file="$REPO_ROOT/astro.config.mjs"
	local config_backup="$REPO_ROOT/astro.config.mjs.bak"
	local scheme="https"
	[[ "$PROXY_MODE" == "none" ]] && scheme="http"

	if [[ -z "$DOMAIN" ]]; then
		return 0
	fi

	cp "$config_file" "$config_backup"
	sed -i "s|site: \"[^\"]*\"|site: \"${scheme}://${DOMAIN}\"|" "$config_file"
	log "patched site URL to ${scheme}://${DOMAIN}"
}

restore_site_url() {
	local config_file="$REPO_ROOT/astro.config.mjs"
	local config_backup="$REPO_ROOT/astro.config.mjs.bak"
	if [[ -f "$config_backup" ]]; then
		mv "$config_backup" "$config_file"
		log "restored astro.config.mjs"
	fi
}

build_app() {
	if [[ "$DRY_RUN" == true ]]; then
		step_begin "local build (dry-run)"
		log "skipping local build"
		step_done
		return
	fi
	if [[ "$SKIP_BUILD" == true ]]; then
		step_begin "local build (skipped)"
		log "skipping local build"
		step_done
		return
	fi

	step_begin "install local dependencies"
	(
		cd "$REPO_ROOT"
		npm ci
	)
	step_done

	patch_site_url

	step_begin "build local app"
	(
		cd "$REPO_ROOT"
		npm run build:server
	)
	step_done

	restore_site_url
}

sync_app() {
	step_begin "sync repository"
	log "copying repo to ${SSH_TARGET}:${REMOTE_STAGE_DIR}"
	if [[ "$DRY_RUN" != true ]]; then
		open_ssh_master
	fi
	run_local rsync -az --delete --no-owner --no-group -e "ssh -p ${SSH_PORT} -o ControlMaster=auto -o ControlPersist=10m -o ControlPath=${SSH_CONTROL_PATH}" \
		--exclude='.git' \
		--exclude='.claude' \
		--exclude='node_modules' \
		--exclude='data' \
		"${REPO_ROOT}/" "${SSH_TARGET}:${REMOTE_STAGE_DIR}/"
	step_done
}

install_remote_service() {
	step_begin "install remote service"
	local remote_script
	remote_script="$(cat <<'REMOTESCRIPT'
set -Eeuo pipefail

INSTALL_DIR="$1"
STAGING_DIR="$2"
SERVICE_NAME="$3"
SERVICE_USER="$4"
SERVICE_GROUP="$5"
PORT="$6"
PROXY_MODE="$7"
DOMAIN="$8"
CADDY_EMAIL="$9"
NPUB="${10:-}"
MULTIUSER="${11:-false}"
NPUBS_JSON="${12:-}"
ADMIN_NPUB="${13:-}"
DRY_RUN=false
CURRENT_STEP=0
CURRENT_STEP_LABEL=""

log() {
	printf '[remote] %s\n' "$*"
}

warn() {
	printf '[remote] warning: %s\n' "$*" >&2
}

die() {
	printf '[remote] error: %s\n' "$*" >&2
	exit 1
}

hr() {
	local width="${1:-64}"
	printf '%*s\n' "$width" '' | tr ' ' '-'
}

panel_line() {
	local text="$1"
	printf '| %-*s |\n' 60 "${text:0:60}"
}

remote_step_begin() {
	CURRENT_STEP=$((CURRENT_STEP + 1))
	CURRENT_STEP_LABEL="$1"
	printf '\n[remote %d] >>> %s\n' "$CURRENT_STEP" "$CURRENT_STEP_LABEL"
}

remote_step_done() {
	printf '[remote %d] [ok] %s\n' "$CURRENT_STEP" "$CURRENT_STEP_LABEL"
	CURRENT_STEP_LABEL=""
}

sudo_run() {
	sudo -n "$@"
}

port_is_listening() {
	ss -H -ltn "sport = :${PORT}" | grep -q .
}

port_is_used() {
	ss -H -tan "sport = :${PORT}" | grep -q .
}

service_is_active() {
	sudo_run systemctl is-active --quiet "${SERVICE_NAME}.service"
}

wait_for_port_release() {
	local attempt
	for attempt in $(seq 1 60); do
		if ! port_is_used; then
			return 0
		fi
		sleep 1
	done
	warn "port ${PORT} did not become free after stopping service"
	return 1
}

wait_for_ready() {
	local attempt
	for attempt in $(seq 1 30); do
		if service_is_active && port_is_listening; then
			return 0
		fi
		sleep 1
	done

	warn "service did not become ready on port ${PORT}"
	sudo_run systemctl status "${SERVICE_NAME}.service" --no-pager -l || true
	sudo_run journalctl -u "${SERVICE_NAME}.service" --no-pager -n 100 || true
	die "service failed to bind to port ${PORT}"
}

choose_port() {
	local candidate="$PORT"
	while ss -H -tan "sport = :${candidate}" | grep -q .; do
		candidate=$((candidate + 1))
		if (( candidate > 65535 )); then
			die "no free ports available starting from ${PORT}"
		fi
	done
	if [[ "$candidate" != "$PORT" ]]; then
		warn "port ${PORT} is in use; using ${candidate} instead"
	fi
	PORT="$candidate"
}

is_true() {
	case "${1,,}" in
		1|true|yes|on) return 0 ;;
		*) return 1 ;;
	esac
}

managed_marker="# managed by nostr-blog"
proxy_mode_resolved="$PROXY_MODE"

command -v node >/dev/null 2>&1 || die "node is required on the remote server"
command -v systemctl >/dev/null 2>&1 || die "systemctl is required on the remote server"
command -v ss >/dev/null 2>&1 || die "ss is required on the remote server"
command -v curl >/dev/null 2>&1 || die "curl is required on the remote server"

log "refreshing sudo credentials"
sudo -v

if [[ "$proxy_mode_resolved" == "auto" ]]; then
	if command -v caddy >/dev/null 2>&1; then
		proxy_mode_resolved="caddy"
	elif command -v nginx >/dev/null 2>&1; then
		proxy_mode_resolved="nginx"
	else
		proxy_mode_resolved="none"
	fi
fi

printf '\n'
hr
panel_line "nostr-blog remote installer"
hr
panel_line "install  : ${INSTALL_DIR}"
panel_line "service  : ${SERVICE_NAME}"
panel_line "port     : ${PORT}"
panel_line "proxy    : ${proxy_mode_resolved}"
panel_line "domain   : ${DOMAIN:-<none>}"
panel_line "multiuser: ${MULTIUSER}"
if [[ "$MULTIUSER" == true && -n "$NPUBS_JSON" ]]; then
	panel_line "npubs    : $(printf '%s' "$NPUBS_JSON" | head -c 60)"
else
	panel_line "npub     : ${NPUB:-<setup UI>}"
fi
hr
printf '\n'

remote_step_begin "prepare install directory"
if [[ "$proxy_mode_resolved" != "none" && -z "$DOMAIN" ]]; then
	die "a domain is required when reverse proxying"
fi
sudo_run install -d -m 0755 "$INSTALL_DIR"
sudo_run rsync -a --delete "$STAGING_DIR"/ "$INSTALL_DIR"/
sudo_run chown -R "${SERVICE_USER}:${SERVICE_GROUP}" "$INSTALL_DIR"
remote_step_done

remote_step_begin "install production dependencies"
sudo_run mkdir -p /var/www/.npm
sudo_run chown -R "${SERVICE_USER}:${SERVICE_GROUP}" /var/www/.npm
(
	cd "$INSTALL_DIR"
	sudo -u "$SERVICE_USER" npm install --omit=dev
)
remote_step_done

remote_step_begin "ensure data directory"
sudo_run install -d -m 0755 "${INSTALL_DIR}/data"
sudo_run chown -R "${SERVICE_USER}:${SERVICE_GROUP}" "${INSTALL_DIR}/data"

if [[ -n "$NPUB" || -n "$NPUBS_JSON" ]]; then
	local admin_hex=""
	if [[ -n "$ADMIN_NPUB" ]]; then
		admin_hex="$(node --input-type=module -e "import {nip19} from 'nostr-tools'; const {data} = nip19.decode('$ADMIN_NPUB'); console.log(data)" 2>/dev/null || true)"
	fi

	if [[ "$MULTIUSER" == true && -n "$NPUBS_JSON" ]]; then
		if [[ -n "$admin_hex" ]]; then
			log "writing multi-author config with admin"
			printf '{"authors":%s,"admins":["%s"]}\n' "$NPUBS_JSON" "$admin_hex" | sudo_run tee "${INSTALL_DIR}/data/config.json" >/dev/null
		else
			log "writing multi-author config"
			printf '{"authors":%s}\n' "$NPUBS_JSON" | sudo_run tee "${INSTALL_DIR}/data/config.json" >/dev/null
		fi
	elif [[ -n "$NPUB" ]]; then
		if [[ -n "$admin_hex" ]]; then
			log "writing npub config with admin"
			printf '{"authors":["%s"],"admins":["%s"]}\n' "$NPUB" "$admin_hex" | sudo_run tee "${INSTALL_DIR}/data/config.json" >/dev/null
		else
			log "writing npub config"
			printf '{"npub":"%s"}\n' "$NPUB" | sudo_run tee "${INSTALL_DIR}/data/config.json" >/dev/null
		fi
	fi
	sudo_run chown "${SERVICE_USER}:${SERVICE_GROUP}" "${INSTALL_DIR}/data/config.json"
fi
remote_step_done

install_service() {
	local service_file="/tmp/${SERVICE_NAME}.service"

	cat >"$service_file" <<SERVICEEOF
[Unit]
Description=nostr-blog
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
User=${SERVICE_USER}
Group=${SERVICE_GROUP}
ExecStart=/usr/bin/node ${INSTALL_DIR}/dist/server/entry.mjs
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=HOST=127.0.0.1

[Install]
WantedBy=multi-user.target
SERVICEEOF

	sudo_run install -m 0644 "$service_file" /etc/systemd/system/${SERVICE_NAME}.service
	rm -f "$service_file"
}

detect_caddy_snippet_dir() {
	local main_file="/etc/caddy/Caddyfile"
	local dir
	if [[ -n "${NOSTR_BLOG_CADDY_SNIPPET_DIR:-}" ]]; then
		printf '%s' "$NOSTR_BLOG_CADDY_SNIPPET_DIR"
		return 0
	fi
	if [[ -f "$main_file" ]]; then
		for dir in /etc/caddy/conf.d /etc/caddy/Caddyfile.d; do
			if grep -qE "^[[:space:]]*import[[:space:]].*${dir}/\\*(\\.caddy)?\"?" "$main_file" 2>/dev/null; then
				printf '%s' "$dir"
				return 0
			fi
		done
	fi
	for dir in /etc/caddy/conf.d /etc/caddy/Caddyfile.d; do
		if [[ -d "$dir" ]]; then
			printf '%s' "$dir"
			return 0
		fi
	done
	printf '%s' /etc/caddy/conf.d
}

write_managed_file() {
	local target="$1"
	local content="$2"
	if [[ -f "$target" ]] && ! grep -qF "$managed_marker" "$target"; then
		die "${target} exists and is not managed by this script; refusing to overwrite"
	fi
	local tmp
	tmp="$(mktemp)"
	printf '%s\n' "$content" >"$tmp"
	sudo_run install -d -m 0755 "$(dirname "$target")"
	sudo_run install -m 0644 "$tmp" "$target"
	rm -f "$tmp"
}

configure_caddy() {
	local domain="$1"
	local port="$2"
	local main_file="/etc/caddy/Caddyfile"
	local snippet_dir snippet_file import_line content
	remote_step_begin "configure caddy"
	snippet_dir="$(detect_caddy_snippet_dir)"
	snippet_file="${snippet_dir}/${SERVICE_NAME}.caddy"
	import_line="import ${snippet_dir}/*.caddy"

	log "configuring caddy for ${domain}"
	sudo_run install -d -m 0755 "$snippet_dir"

	# Always write the snippet with the current port (sourced by import line
	# when it exists, or available if the user adds the import later).
	content="${managed_marker}
${domain} {
	${CADDY_EMAIL:+tls ${CADDY_EMAIL}}
	encode zstd gzip
	reverse_proxy localhost:${port}
}"
	write_managed_file "$snippet_file" "$content"

	if [[ ! -f "$main_file" ]]; then
		# Fresh Caddyfile: create with snippet import.
		write_managed_file "$main_file" "${managed_marker}
${import_line}"
	else
		# Caddyfile already imports a snippet dir -> snippet is already loaded.
		if grep -qE '^[[:space:]]*import[[:space:]].*(/etc/caddy/)?(conf\.d|Caddyfile\.d)/\*(\.caddy)?' "$main_file"; then
			log "existing Caddyfile already imports a snippet directory; leaving it unchanged"

		# Caddyfile is managed by nostr-blog -> add the snippet import.
		elif grep -qF "$managed_marker" "$main_file"; then
			log "existing Caddyfile is managed by nostr-blog; adding snippet import"
			local current_content
			current_content="$(cat "$main_file")"
			write_managed_file "$main_file" "${current_content}

${import_line}"

		# Domain is already defined directly in the Caddyfile -> update port in place.
		elif grep -qE "^\s*${domain}\s*{" "$main_file"; then
			log "updating port to ${port} in existing Caddyfile block for ${domain}"
			local backup_file="${main_file}.bak.${SERVICE_NAME}"
			sudo_run cp "$main_file" "$backup_file"
			sudo_run sed -i "s|\(reverse_proxy\s\+localhost:\)[0-9]\+|\1${port}|" "$main_file"

		# No snippet import and domain not in Caddyfile -> safely add import.
		else
			log "adding snippet import to Caddyfile"
			local backup_file="${main_file}.bak.${SERVICE_NAME}"
			sudo_run cp "$main_file" "$backup_file"
			printf '\n%s\n%s\n' "$managed_marker" "$import_line" | sudo_run tee -a "$main_file" >/dev/null
		fi
	fi

	if command -v caddy >/dev/null 2>&1; then
		sudo_run caddy validate --config "$main_file"
		log "reloading caddy"
		sudo_run systemctl reload caddy 2>/dev/null || sudo_run caddy reload --config "$main_file" 2>/dev/null || sudo_run systemctl restart caddy
	fi
	remote_step_done
}

detect_nginx_style() {
	local nginx_main="/etc/nginx/nginx.conf"
	if [[ -n "${NOSTR_BLOG_NGINX_STYLE:-}" ]]; then
		printf '%s' "$NOSTR_BLOG_NGINX_STYLE"
		return 0
	fi
	if [[ -f "$nginx_main" ]] && grep -qE 'include[[:space:]]+.*/conf\.d/\*\.conf;' "$nginx_main"; then
		printf '%s' "conf.d"
		return 0
	fi
	if [[ -f "$nginx_main" ]] && grep -qE 'include[[:space:]]+.*/sites-enabled/\*;' "$nginx_main"; then
		printf '%s' "sites"
		return 0
	fi
	printf '%s' "unknown"
}

configure_nginx() {
	local domain="$1"
	local port="$2"
	local style
	style="$(detect_nginx_style)"

	log "configuring nginx for ${domain}"
	remote_step_begin "configure nginx"
	case "$style" in
		conf.d)
			local conf_file="/etc/nginx/conf.d/${SERVICE_NAME}.conf"
			local content
			content="${managed_marker}
server {
	listen 80;
	server_name ${domain};

	location / {
		proxy_pass http://127.0.0.1:${port};
		proxy_http_version 1.1;
		proxy_set_header Upgrade \$http_upgrade;
		proxy_set_header Connection \"upgrade\";
		proxy_set_header Host \$host;
		proxy_set_header X-Real-IP \$remote_addr;
		proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto \$scheme;
		proxy_read_timeout 3600;
		proxy_send_timeout 3600;
	}
}"
			write_managed_file "$conf_file" "$content"
			;;
		sites)
			local sites_available="/etc/nginx/sites-available/${SERVICE_NAME}.conf"
			local sites_enabled="/etc/nginx/sites-enabled/${SERVICE_NAME}.conf"
			local content
			content="${managed_marker}
server {
	listen 80;
	server_name ${domain};

	location / {
		proxy_pass http://127.0.0.1:${port};
		proxy_http_version 1.1;
		proxy_set_header Upgrade \$http_upgrade;
		proxy_set_header Connection \"upgrade\";
		proxy_set_header Host \$host;
		proxy_set_header X-Real-IP \$remote_addr;
		proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto \$scheme;
		proxy_read_timeout 3600;
		proxy_send_timeout 3600;
	}
}"
			write_managed_file "$sites_available" "$content"
			if [[ -e "$sites_enabled" && ! -L "$sites_enabled" ]]; then
				die "${sites_enabled} exists and is not a symlink; refusing to overwrite"
			fi
			if [[ -L "$sites_enabled" ]]; then
				local current_target
				current_target="$(readlink "$sites_enabled")"
				if [[ "$current_target" != "$sites_available" ]]; then
					die "${sites_enabled} points to ${current_target}; refusing to change it"
				fi
			else
				sudo_run ln -s "$sites_available" "$sites_enabled"
			fi
			;;
		unknown)
			warn "/etc/nginx/nginx.conf does not clearly enable conf.d or sites-enabled"
			warn "leaving nginx configuration unchanged"
			return 0
			;;
	esac

	sudo_run nginx -t
	sudo_run systemctl reload nginx 2>/dev/null || sudo_run systemctl restart nginx
	remote_step_done
}

configure_proxy() {
	case "$proxy_mode_resolved" in
		none)
			log "reverse proxy disabled"
			return 0
			;;
		caddy)
			command -v caddy >/dev/null 2>&1 || die "caddy is not installed on the remote server"
			configure_caddy "$DOMAIN" "$PORT"
			;;
		nginx)
			command -v nginx >/dev/null 2>&1 || die "nginx is not installed on the remote server"
			configure_nginx "$DOMAIN" "$PORT"
			;;
		*)
			die "unknown proxy mode: $proxy_mode_resolved"
			;;
	esac
}

log "normalizing ownership"
sudo_run chmod 0755 "$INSTALL_DIR"

log "stopping existing service"
sudo_run systemctl stop "${SERVICE_NAME}.service" 2>/dev/null || true

if ! wait_for_port_release; then
	choose_port
	log "selected port ${PORT}"
fi

install_service

log "reloading systemd"
sudo_run systemctl daemon-reload
sudo_run systemctl reset-failed "${SERVICE_NAME}.service" 2>/dev/null || true
sudo_run systemctl enable "${SERVICE_NAME}.service"
sudo_run systemctl start "${SERVICE_NAME}.service"

remote_step_begin "smoke test"
wait_for_ready
curl -fsS "http://127.0.0.1:${PORT}/" >/dev/null
remote_step_done

configure_proxy

log "deployment complete"
REMOTESCRIPT
)"
	local remote_script_file
	remote_script_file="$(mktemp)"
	# Build NPUBS as a JSON array for multi-user
	local npubs_json=""
	if [[ "${#NPUBS[@]}" -gt 0 ]]; then
		npubs_json="["
		local first=true
		for n in "${NPUBS[@]}"; do
			$first && first=false || npubs_json+=","
			npubs_json+="\"$n\""
		done
		npubs_json+="]"
	fi

	printf '%s\n' "$remote_script" >"$remote_script_file"
	if [[ "$DRY_RUN" == true ]]; then
		local remote_args
		printf -v remote_args '%q %q %q %q %q %q %q %q %q %q %q %q %q' \
			"$INSTALL_DIR" "$REMOTE_STAGE_DIR" "$SERVICE_NAME" "$SERVICE_USER" "$SERVICE_GROUP" "$PORT" "$PROXY_MODE" "$DOMAIN" "$CADDY_EMAIL" "$NPUB" "$MULTIUSER" "$npubs_json" "$ADMIN_NPUB"
		printf '[dry-run] scp -P %s -o ControlMaster=auto -o ControlPersist=10m -o ControlPath=%q %q %q:%q\n' \
			"$SSH_PORT" "$SSH_CONTROL_PATH" "$remote_script_file" "$SSH_TARGET" "/tmp/${SERVICE_NAME}-deploy.sh"
		printf '[dry-run] ssh -tt -p %s -o ControlMaster=auto -o ControlPersist=10m -o ControlPath=%q %q bash %q %s\n' \
			"$SSH_PORT" "$SSH_CONTROL_PATH" "$SSH_TARGET" "/tmp/${SERVICE_NAME}-deploy.sh" "$remote_args"
		rm -f "$remote_script_file"
		step_done
		return 0
	fi
	open_ssh_master
	scp -P "$SSH_PORT" \
		-o "ControlMaster=auto" \
		-o "ControlPersist=10m" \
		-o "ControlPath=${SSH_CONTROL_PATH}" \
		"$remote_script_file" "$SSH_TARGET:/tmp/${SERVICE_NAME}-deploy.sh"
	rm -f "$remote_script_file"
	ssh -tt -p "$SSH_PORT" \
		-o "ControlMaster=auto" \
		-o "ControlPersist=10m" \
		-o "ControlPath=${SSH_CONTROL_PATH}" \
		"$SSH_TARGET" "bash /tmp/${SERVICE_NAME}-deploy.sh $(printf '%q ' "$INSTALL_DIR" "$REMOTE_STAGE_DIR" "$SERVICE_NAME" "$SERVICE_USER" "$SERVICE_GROUP" "$PORT" "$PROXY_MODE" "$DOMAIN" "$CADDY_EMAIL" "$NPUB" "$MULTIUSER" "$npubs_json" "$ADMIN_NPUB")"
	step_done
}

while [[ $# -gt 0 ]]; do
	case "$1" in
		--host)
			SSH_TARGET="${2:-}"
			shift 2
			;;
		--port)
			PORT="${2:-}"
			shift 2
			;;
		--install-dir)
			INSTALL_DIR="${2:-}"
			shift 2
			;;
		--service-user)
			SERVICE_USER="${2:-}"
			shift 2
			;;
		--service-group)
			SERVICE_GROUP="${2:-}"
			shift 2
			;;
		--proxy)
			PROXY_MODE="${2:-}"
			shift 2
			;;
		--domain)
			DOMAIN="${2:-}"
			shift 2
			;;
		--caddy-email)
			CADDY_EMAIL="${2:-}"
			shift 2
			;;
		--npub)
			NPUB="${2:-}"
			NPUBS+=("$NPUB")
			shift 2
			;;
		--multiuser)
			MULTIUSER=true
			shift
			;;
		--admin-npub)
			ADMIN_NPUB="${2:-}"
			shift 2
			;;
		--ssh-port)
			SSH_PORT="${2:-}"
			shift 2
			;;
		--skip-build)
			SKIP_BUILD=true
			shift
			;;
		--dry-run)
			DRY_RUN=true
			shift
			;;
		-h|--help)
			usage
			exit 0
			;;
		*)
			die "unknown option: $1"
			;;
	esac
done

if [[ -z "$SSH_TARGET" ]]; then
	SSH_TARGET="${NOSTR_BLOG_SSH_TARGET:-}"
fi
if [[ -z "$SSH_TARGET" ]]; then
	usage
	die "missing required option: --host"
fi

if [[ "$PORT" == "4321" && -n "${NOSTR_BLOG_PORT:-}" ]]; then
	PORT="$NOSTR_BLOG_PORT"
fi
if [[ "$INSTALL_DIR" == "/var/www/nostr-blog" && -n "${NOSTR_BLOG_INSTALL_DIR:-}" ]]; then
	INSTALL_DIR="$NOSTR_BLOG_INSTALL_DIR"
fi
if [[ "$SERVICE_USER" == "www-data" && -n "${NOSTR_BLOG_SERVICE_USER:-}" ]]; then
	SERVICE_USER="$NOSTR_BLOG_SERVICE_USER"
fi
if [[ "$SERVICE_GROUP" == "www-data" && -n "${NOSTR_BLOG_SERVICE_GROUP:-}" ]]; then
	SERVICE_GROUP="$NOSTR_BLOG_SERVICE_GROUP"
fi
if [[ "$PROXY_MODE" == "auto" && -n "${NOSTR_BLOG_PROXY:-}" ]]; then
	PROXY_MODE="$NOSTR_BLOG_PROXY"
fi
if [[ -z "$DOMAIN" ]]; then
	DOMAIN="${NOSTR_BLOG_DOMAIN:-}"
fi
if [[ -z "$CADDY_EMAIL" ]]; then
	CADDY_EMAIL="${NOSTR_BLOG_CADDY_EMAIL:-}"
fi
if [[ -z "$NPUB" ]]; then
	NPUB="${NOSTR_BLOG_NPUB:-}"
fi
if [[ -z "$ADMIN_NPUB" ]]; then
	ADMIN_NPUB="${NOSTR_BLOG_ADMIN_NPUB:-}"
fi
if [[ "$MULTIUSER" == false && -n "${NOSTR_BLOG_MULTIUSER:-}" ]]; then
	is_true "$NOSTR_BLOG_MULTIUSER" && MULTIUSER=true || true
fi
if [[ "$SSH_PORT" == "22" && -n "${NOSTR_BLOG_SSH_PORT:-}" ]]; then
	SSH_PORT="$NOSTR_BLOG_SSH_PORT"
fi
if [[ "$DRY_RUN" == false && -n "${NOSTR_BLOG_DRY_RUN:-}" ]]; then
	is_true "$NOSTR_BLOG_DRY_RUN" && DRY_RUN=true || true
fi
if [[ "$SKIP_BUILD" == false && -n "${NOSTR_BLOG_SKIP_BUILD:-}" ]]; then
	is_true "$NOSTR_BLOG_SKIP_BUILD" && SKIP_BUILD=true || true
fi

proxy_mode_resolved="$PROXY_MODE"

cleanup() {
	restore_site_url
}
trap 'cleanup' EXIT
trap 'on_error $? $LINENO' ERR

if [[ "$DRY_RUN" == true ]]; then
	log "performing dry-run deployment"
fi

if [[ ! -t 0 ]]; then
	log "non-interactive tty"
else
	TTY_AVAILABLE=true
fi

render_header

build_app
sync_app
install_remote_service

log "done"
