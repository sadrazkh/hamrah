"""Single-use, synthetic PostgreSQL 18 backup drill. Requires cryptography."""
import argparse
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def unseal(path, key):
    blob = path.read_bytes()
    return AESGCM(key.read_bytes()).decrypt(blob[:12], blob[12:], path.name.encode())


def seal(source, target, key):
    data = source.read_bytes()
    if target.exists():
        if unseal(target, key) != data:
            raise RuntimeError("archive collision")
        return
    nonce = secrets.token_bytes(12)
    tmp = target.with_suffix(".partial")
    with tmp.open("wb") as stream:
        stream.write(nonce + AESGCM(key.read_bytes()).encrypt(nonce, data, target.name.encode()))
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(target)


def verify_target(check, index, run, query):
    """Only boot a fresh copy of the verified synthetic base, with archival disabled."""
    copy = check / f"restore-{index}"
    shutil.copytree(check / "image", copy)
    copy.chmod(0o700)
    # Supply WAL only from the isolated verification tree.
    python = "python" if os.name == "nt" else "python3"
    (check / "copy_wal.py").write_text(
        "import pathlib, shutil, sys\n"
        "source = pathlib.Path('../wal') / pathlib.Path(sys.argv[1]).name\n"
        "if not source.is_file(): sys.exit(1)\n"
        "shutil.copyfile(source, sys.argv[2])\n", encoding="ascii")
    with (copy / "postgresql.conf").open("a", encoding="ascii") as config:
        config.write(f"""
archive_mode = off
restore_command = '{python} ../copy_wal.py "%f" "%p"'
recovery_target_name = 'hamrah_target_{index}'
recovery_target_action = 'pause'
hot_standby = on
default_transaction_read_only = on
""")
    (copy / "recovery.signal").touch()
    log = check / f"restore-{index}.log"
    try:
        run("pg_ctl", "start", "-D", copy, "-l", log, "-w")
        until = time.monotonic() + 30
        while query("SELECT pg_is_in_recovery() AND pg_get_wal_replay_pause_state()='paused'") != "t":
            if time.monotonic() >= until:
                raise RuntimeError("restore failed to pause")
            time.sleep(0.25)
        if query("SHOW transaction_read_only") != "on":
            raise RuntimeError("restore is writable")
        if query("SELECT string_agg(id::text, ',' ORDER BY id) FROM rehearsal") != ("0", "0,1")[index]:
            raise RuntimeError("restore crossed target or missed committed rows")
        print(f"PASS target {index}: {index+1} committed rows, later marker absent, paused read-only")
    finally:
        if (copy / "postmaster.pid").exists():
            run("pg_ctl", "stop", "-D", copy, "-m", "fast", "-w")


def rehearse(pg, root, restore=False):
    cluster = root / "cluster"
    vault = root / "vault"
    vault.mkdir()
    key = root / "drill.key"
    key.write_bytes(AESGCM.generate_key(bit_length=256))
    password = secrets.token_hex(32)
    proof = root / "password"
    proof.write_text(password + "\n", encoding="ascii")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    env.update(PGHOST="127.0.0.1", PGPORT=str(port), PGUSER="rehearsal",
               PGPASSWORD=password, PGDATABASE="postgres", PGCONNECT_TIMEOUT="5")
    env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env["PATH"]

    def run(tool, *args):
        if tool == "pg_ctl":
            with (root / "ctl.log").open("a") as log:
                subprocess.run([pg / tool, *args], env=env, check=True, stdout=log, stderr=log, cwd=root)
            return
        return subprocess.run([pg / tool, *args], env=env, check=True, stdout=subprocess.PIPE,
                              text=True, cwd=root).stdout.strip()

    if "PostgreSQL) 18." not in run("postgres", "--version"):
        raise RuntimeError("PostgreSQL 18 required")
    run("initdb", "-D", cluster, "--locale=C", "-E", "UTF8", "--auth=scram-sha-256",
        "-U", "rehearsal", "--pwfile", proof)
    shutil.copyfile(__file__, root / "rehearsal.py")
    python = "python" if os.name == "nt" else "python3"
    with (cluster / "postgresql.conf").open("a", encoding="ascii") as config:
        config.write(f"""
archive_mode = on
archive_command = '{python} ../rehearsal.py --segment "%p" "%f"'
listen_addresses = '127.0.0.1'
port = {port}
""")
        if os.name != "nt":
            config.write("unix_socket_directories = ''\n")

    def query(statement):
        return run("psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-c", statement)

    run("pg_ctl", "start", "-D", cluster, "-l", root / "server.log", "-w")
    try:
        query("CREATE TABLE rehearsal(id integer PRIMARY KEY)")
        backup = root / "base"
        run("pg_basebackup", "-D", backup, "-X", "none", "-c", "fast")
        with tarfile.open(root / "image.tar.gz", "w:gz") as tar:
            tar.add(backup, arcname="image")
        seal(root / "image.tar.gz", vault / "image", key)
        segments = []
        for i in range(2):
            query(f"INSERT INTO rehearsal VALUES ({i})")
            if restore:
                query(f"SELECT pg_create_restore_point('hamrah_target_{i}')")
                if i == 1:
                    query("INSERT INTO rehearsal VALUES (2)")
            segments.append(query("SELECT pg_walfile_name(pg_switch_wal())"))
        until = time.monotonic() + 40
        while not all((vault / name).exists() for name in segments):
            if time.monotonic() > until:
                raise RuntimeError("archive timeout")
            time.sleep(0.25)
    finally:
        run("pg_ctl", "stop", "-D", cluster, "-m", "fast", "-w")

    # Only encrypted storage is used as input below.
    check = root / "verify"
    check.mkdir()
    (check / "base.tar.gz").write_bytes(unseal(vault / "image", key))
    with tarfile.open(check / "base.tar.gz") as tar:
        tar.extractall(check, filter="data")
    wal = check / "wal"
    wal.mkdir()
    for path in vault.iterdir():
        if len(path.name) == 24:
            (wal / path.name).write_bytes(unseal(path, key))
    run("pg_verifybackup", "-w", wal, check / "image")
    if len(set(segments)) != 2:
        raise RuntimeError("missing post-backup WAL")
    run("pg_waldump", "-q", "-p", wal, *segments)
    if restore:
        for index in (0, 1):
            verify_target(check, index, run, query)
    for path in (vault / "image", vault / segments[0]):
        try:
            unseal(path, root / "unavailable.key")
        except FileNotFoundError:
            continue
        raise RuntimeError("unexpected key availability")
    (wal / segments[0]).rename(check / "gap")
    try:
        run("pg_waldump", "-q", "-p", wal, *segments)
    except subprocess.CalledProcessError:
        print("PASS encrypted base, WAL, missing-key and gap rejection")
        return
    raise RuntimeError("gap accepted")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    args = parser.add_mutually_exclusive_group(required=True)
    args.add_argument("--pg-bin", type=Path)
    args.add_argument("--segment", nargs=2)
    parser.add_argument("--restore", action="store_true", help="Also boot two read-only recovery targets")
    options = parser.parse_args()
    if options.segment:
        source, name = options.segment
        if not name.isascii() or not name.replace(".", "").isalnum() or Path(source).name != name:
            raise ValueError("invalid archive name")
        seal(Path(source), Path("../vault") / name, Path("../drill.key"))
    else:
        with tempfile.TemporaryDirectory(prefix="hamrah-rehearsal-") as directory:
            rehearse(options.pg_bin.resolve(), Path(directory), options.restore)
