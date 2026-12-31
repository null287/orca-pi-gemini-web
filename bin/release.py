"""Build a deterministic source-only release. Python 3.11+, standard library."""
from pathlib import Path
import hashlib
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FILES = """
.gitattributes .gitignore .npmrc LICENSE NOTICE.md README.md README.en.md SECURITY.md
docs/assets/cover.svg docs/assets/launcher.svg docs/assets/meter.svg
INSTALL.md Install.cmd Install.command bin/portable-node.ps1 bin/install.mjs bin/connect.mjs test/installer.test.mjs
package.json package-lock.json
bin/doctor.mjs bin/launch.mjs bin/setup.mjs bin/release.py
lib/paths.mjs
bridge/accounts.mjs bridge/index.mjs bridge/pool.mjs bridge/provider-stream.mjs bridge/quota.mjs
docs/accounts.md docs/panel.md docs/provider.md
native/LICENSE.orca native/README.md native/orca-1.4.324.patch native/orca-1.4.327.patch native/orca-1.4.329.patch native/patch.mjs
quota-plugin/orca-plugin.json
quota-plugin/src/panel.check.ts quota-plugin/src/panel.test.tsx quota-plugin/src/panel.tsx
quota-plugin/src/protocol.ts quota-plugin/src/quota.ts quota-plugin/src/shared.ts quota-plugin/src/worker.ts
test/launch.test.mjs test/native-patch.test.mjs test/panel.mjs test/pool-isolation.mjs test/pool.test.mjs
test/provider.test.mjs test/rpc.test.mjs test/setup.test.mjs
""".split()
RULES = {
    "home directory": r"(?i)(?:[a-z]:[\\/]+Users[\\/]+|/(?:home|Users)/)[^/\\\s]+",
    "private key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "credential": r"(?:gh[pousr]_|github_pat_|AIza|ya29\.|GOCSPX-|sk-)[a-zA-Z0-9_\-]{17,}",
    "bearer": r"(?i)Bearer [a-z0-9._=-]{20,}",
    "email": r"(?i)[a-z0-9._%+-]+@(?!(?:[a-z0-9.-]+\.)?(?:invalid|example|test)\b|example\.(?:org|com|net)\b)[a-z0-9.-]+\.[a-z]{2,}\b"
}


def inputs():
    for name in sorted(FILES):
        path = ROOT / name
        if (not path.is_file() or path.resolve() != path or path.stat().st_nlink != 1
                or path.stat().st_size > 1024 * 1024):
            raise ValueError(f"Missing or unsafe source: {name}")
        data = path.read_bytes()
        text = data.decode("utf-8")
        if "\x00" in text:
            raise ValueError(f"Unexpected binary: {name}")
        for title, pattern in RULES.items():
            match = re.search(pattern, text)
            if match:
                line = text.count("\n", 0, match.start()) + 1
                raise ValueError(f"Review {title} at {name}:{line}")
        if name == "quota-plugin/orca-plugin.json":
            settings = {x["key"]: x["default"] for x in json.loads(text)["contributes"]["settings"]}
            if any(settings[k] != "" for k in ("dataHome", "nodePath", "projectRoot")):
                raise ValueError("Never ship a configured manifest")
        if name == "package-lock.json":
            for key, entry in json.loads(text)["packages"].items():
                if key and (not entry["resolved"].startswith("https://registry.npmjs.org/")
                            or not entry["integrity"].startswith("sha512-")):
                    raise ValueError("Unexpected dependency source")
        yield name, data


def main():
    files = dict(inputs())
    version = json.loads(files["package.json"])["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a numeric version")
    stem = "orca-pi-gemini-web-" + version
    folder = ROOT / "dist"
    folder.mkdir(exist_ok=True)
    if folder.resolve() != folder:
        raise ValueError("Unexpected output link")
    path = folder / (stem + ".zip")
    sidecar = folder / (path.name + ".sha256")
    for dest in (path, sidecar):
        if dest.is_symlink() or (dest.exists() and (not dest.is_file() or dest.stat().st_nlink != 1)):
            raise ValueError("Unsafe output path")
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in files.items():
            info = zipfile.ZipInfo(f"{stem}/{name}", (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name == "Install.command" else 0o100644) << 16
            archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() or len(archive.namelist()) != len(files):
            raise ValueError("Archive verification failed")
        for name, content in files.items():
            if archive.read(stem + "/" + name) != content:
                raise ValueError(f"Content mismatch: {name}")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    sidecar.write_text(f"{digest}  {path.name}\n", encoding="ascii", newline="\n")
    print(f"{len(files)} sources | {path.name} | SHA256 {digest}")


if __name__ == "__main__":
    main()
