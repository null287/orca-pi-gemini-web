#!/bin/bash
# macOS Finder entry. Also accepts sh Install.command and /bin/bash Install.command.
if [ -z "${BASH_VERSION:-}" ]; then
    exec /bin/bash "$0" "$@"
fi
set +o posix
set -eu -o pipefail
umask 077
unset CDPATH NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE NODE_V8_COVERAGE NODE_REDIRECT_WARNINGS
unset PERL5OPT PERL5LIB TAR_OPTIONS
mode=--guided
usage() {
    printf '%s\n' 'Usage: Install.command [--agent|--prepare|--terminal|--terminal-only|--check]' >&2
    exit 2
}
[ "$#" -le 1 ] || usage
if [ "$#" -eq 1 ]; then
    case "$1" in
        --agent|--prepare|--terminal|--terminal-only|--check) mode=$1 ;;
        *) usage ;;
    esac
fi

stage=
finish() {
    local status=$?
    trap - EXIT
    if [ -n "$stage" ] && [ "${stage%/*}" = "$cache" ] && [ ! -L "$stage" ]; then
        # Only our private mktemp directory, never a pre-existing installation.
        case "${stage##*/}" in .install.????????) /bin/rm -rf -- "$stage" || : ;; esac
    fi
    if [ "$status" -ne 0 ] && { [ "$mode" != --check ] || [ "$status" -ne 2 ]; }; then
        printf '%s\n' 'See INSTALL.md. Ask a local installation agent to run --check and adapt this project.' \
            '请让本机安装智能体先运行 --check，再按 INSTALL.md 适配此项目。请勿分享登录信息。' >&2
    fi
    if [ "$mode" = --guided ] && [ -t 0 ] && [ -t 1 ]; then
        printf '%s' 'Press Return to close / 按回车结束 '
        IFS= read -r _ || :
    fi
    exit "$status"
}
trap finish EXIT
fail() { printf '%s\n' "$1" >&2; exit 1; }

[ "$(/usr/bin/uname -s)" = Darwin ] || fail 'macOS required / 请在 Mac 上运行'
[ "$EUID" -ne 0 ] && [ -z "${ORCA_CLI_CWD:-}" ] || fail 'Use a local, non-root desktop session / 请用本机普通用户运行'
case "${HOME:-}" in
    /|*:*|*$'\n'*|*$'\r'*|*/../*|*/..) fail 'Unsafe home directory' ;;
    /*) ;;
    *) fail 'Absolute home directory required' ;;
esac
[ -d "$HOME" ] && [ -O "$HOME" ] && [ ! -L "$HOME" ] || fail 'Unsafe home directory'
[ ! -L "$0" ] || fail 'Run the original Install.command'
root=$(cd -P -- "$(/usr/bin/dirname "$0")" && pwd -P)
entry="$root/bin/install.mjs"
[ ! -L "$root/bin" ] && [ -f "$entry" ] && [ ! -L "$entry" ] || fail 'Extract the entire project first / 请完整解压项目'

# A translated shell reports x86_64 even on Apple Silicon.
machine=$(/usr/bin/uname -m)
if [ "$machine" = x86_64 ] && [ "$(/usr/sbin/sysctl -in sysctl.proc_translated 2>/dev/null || :)" = 1 ]; then
    machine=arm64
fi
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt (darwin .tar.gz)
case "$machine" in
    arm64) arch=arm64; sha=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    x86_64) arch=x64; sha=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    *) fail 'Unsupported Mac architecture' ;;
esac
name="node-v24.24.0-darwin-$arch"
cache="$HOME/Library/Caches/OrcaPiWeb"
target="$cache/$name"
conflict='Unexpected Node.js cache. No replacement / 缓存异常，未覆盖'

# Finder may not inherit the login shell's PATH. Keep changes local to this process.
original_path=${PATH:-}
PATH=/usr/bin:/bin:/usr/sbin:/sbin
IFS=: read -r -a dirs <<< "$original_path:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:$HOME/.local/bin"
for d in "${dirs[@]}"; do
    case "$d" in /*) PATH="$PATH:$d" ;; esac
done
export PATH

cache_dirs() {
    local d permissions
    for d in "$HOME/Library" "$HOME/Library/Caches" "$cache"; do
        if [ "$1" = create ] && [ ! -e "$d" ] && [ ! -L "$d" ]; then
            /bin/mkdir -m 700 "$d"
        fi
        [ ! -L "$d" ] || fail "$conflict"
        if [ -e "$d" ]; then
            [ -d "$d" ] && [ -O "$d" ] || fail "$conflict"
            if [ "$d" = "$cache" ]; then
                permissions=$(/usr/bin/stat -f %Lp "$d")
                [ "$permissions" = 700 ] || fail "$conflict"
            fi
        fi
    done
}

# Bind the local receipt to both the pinned archive and the installed Node/npm files.
# Recheck without executing anything from the cache first.
fingerprint() (
    cd -P -- "$1" || exit 1
    local d
    for d in bin lib lib/node_modules lib/node_modules/npm lib/node_modules/npm/bin; do
        [ -d "$d" ] && [ ! -L "$d" ] || exit 1
    done
    [ -f bin/node ] && [ -x bin/node ] && [ ! -L bin/node ] || exit 1
    [ -f lib/node_modules/npm/bin/npm-cli.js ] && [ ! -L lib/node_modules/npm/bin/npm-cli.js ] || exit 1
    {
        printf '%s\n' "$sha"
        /usr/bin/shasum -a 256 bin/node || exit 1
        LC_ALL=C /usr/bin/find -s lib/node_modules/npm \
            \( -type f -exec /usr/bin/shasum -a 256 {} + \) -o \
            \( -type l -print -exec /usr/bin/readlink {} \; \)
    } | /usr/bin/shasum -a 256
)

probe() {
    local result
    [ -f "$1" ] && [ -x "$1" ] || return 1
    result=$("$1" -e '
        const [major,minor] = process.versions.node.split(".").map(Number)
        if (process.platform !== "darwin" || major !== 24 || minor < 15) process.exit(1)
        const path = require("node:path")
        const npm = path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")
        if (require("node:fs").statSync(npm).isFile()) console.log("node24-npm")
    ' </dev/null 2>/dev/null) || return 1
    [ "$result" = node24-npm ]
}

download_node() {
    cache_dirs create
    stage=$(/usr/bin/mktemp -d "$cache/.install.XXXXXXXX")
    printf '%s\n' "Preparing private Node.js 24.24.0 ($arch) / 正在准备独立运行环境"
    /usr/bin/curl -q --proto '=https' --fail --show-error --silent --connect-timeout 20 --max-time 300 \
        --output "$stage/node.tar.gz" "https://nodejs.org/dist/v24.24.0/$name.tar.gz"
    local actual
    actual=$(/usr/bin/shasum -a 256 < "$stage/node.tar.gz")
    [ "${actual%% *}" = "$sha" ] || fail 'Node.js SHA-256 mismatch / 校验失败'
    /usr/bin/tar -xzf "$stage/node.tar.gz" -C "$stage"
    [ -d "$stage/$name" ] && [ ! -L "$stage/$name" ] || fail "$conflict"
    fingerprint "$stage/$name" > "$stage/$name/.orca-runtime.sha256"
    probe "$stage/$name/bin/node" || fail 'Cannot run the downloaded Node.js with npm on this Mac'
    [ ! -e "$target" ] && [ ! -L "$target" ] || fail "$conflict"
    /bin/mv -n "$stage/$name" "$cache/"
    [ ! -e "$stage/$name" ] || fail "$conflict"
}

cache_dirs inspect
node=
if [ -e "$target" ] || [ -L "$target" ]; then
    receipt="$target/.orca-runtime.sha256"
    [ -d "$target" ] && [ ! -L "$target" ] && [ -O "$target" ] &&
        [ -f "$receipt" ] && [ ! -L "$receipt" ] || fail "$conflict"
    fingerprint "$target" | /usr/bin/cmp -s - "$receipt" || fail "$conflict"
    node="$target/bin/node"
    probe "$node" || fail 'Cached Node.js or npm unavailable'
else
    # Look for actual installations without loading shell startup files or version-manager shims.
    for d in "${dirs[@]}" /opt/homebrew/opt/node@24/bin /usr/local/opt/node@24/bin \
        "$HOME"/.nvm/versions/node/v24.*/bin "$HOME"/.volta/tools/image/node/24.*/bin \
        "$HOME"/Library/"Application Support"/fnm/node-versions/v24.*/installation/bin \
        "$HOME"/.local/share/fnm/node-versions/v24.*/installation/bin \
        "$HOME"/.local/share/mise/installs/node/24.*/bin; do
        case "$d" in */shims|*/.volta/bin) continue ;; /*) ;; *) continue ;; esac
        if probe "$d/node"; then node="$d/node"; break; fi
    done
    if [ -z "$node" ]; then
        if [ "$mode" = --check ]; then
            printf '%s\n' 'NODE_MISSING - Node.js 24.x (>=24.15) with npm required. No download / 未下载'
            exit 2
        fi
        download_node
        node="$target/bin/node"
    fi
fi

export PATH="${node%/*}:$PATH"
"$node" "$entry" "$mode"
