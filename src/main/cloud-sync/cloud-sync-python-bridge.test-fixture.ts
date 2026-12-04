import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

// The reference Python client checkout; override with ORCA_SYNC_PYTHON_ROOT / ORCA_SYNC_PYTHON.
const ORCA_SYNC_ROOT = process.env.ORCA_SYNC_PYTHON_ROOT ?? join(homedir(), 'code', 'orca-sync')
export const PYTHON_BIN = process.env.ORCA_SYNC_PYTHON ?? join(ORCA_SYNC_ROOT, '.venv/bin/python')
const PYTHON_SRC = join(ORCA_SYNC_ROOT, 'src')

// One JSON request on stdin, one JSON reply on stdout; bytes travel as base64.
const BRIDGE = String.raw`
import base64, json, sys
sys.path.insert(0, sys.argv[1])
from pathlib import Path
from orca_sync import crypto, doctor, filters, backups, restore, sync_engine

b64 = lambda data: base64.b64encode(data).decode()
unb64 = lambda text: base64.b64decode(text)

class FakeRemote:
    def __init__(self, rows=()):
        self.rows = {sync_engine.row_key(r): dict(r) for r in rows}
        self.logs = []
    def list_files(self, columns, active_only=False):
        return [{c: r.get(c) for c in columns} for r in self.rows.values()
                if not (active_only and r.get("deleted"))]
    def upsert_files(self, rows):
        for row in rows:
            self.rows[sync_engine.row_key(row)] = dict(row)
    def insert_log(self, device, action, detail):
        self.logs.append([device, action, detail])

def reason_of(fn):
    try:
        fn()
        return None
    except filters.PathRejected as exc:
        return str(exc)

def handle(req):
    op = req["op"]
    key = unb64(req["key"]) if "key" in req else None
    if op == "encrypt":
        return [dict(zip(("ciphertext", "nonce"), crypto.encrypt(key, unb64(i["data"]), crypto.aad_for(i["scope"], i["owner"], i["path"])))) for i in req["items"]]
    if op == "decrypt":
        return [b64(crypto.decrypt(key, i["ciphertext"], i["nonce"], crypto.aad_for(i["scope"], i["owner"], i["path"]))) for i in req["items"]]
    if op == "fingerprint":
        return [doctor.fingerprint(unb64(k)) for k in req["keys"]]
    if op == "validate_item":
        return [reason_of(lambda c=c: filters.validate_item(*c)) for c in req["cases"]]
    if op == "validate_bot_json":
        return [filters.validate_bot_json(unb64(c)) for c in req["cases"]]
    if op == "sanitize_url":
        return [filters.sanitize_url(u) for u in req["urls"]]
    if op == "render_manifest":
        return b64(filters.render_manifest(filters.sanitize_servers(req["servers"])))
    if op == "scan":
        return [[*i.key, i.sha256] for i in filters.scan(Path(req["home"]), warn=lambda m: None)]
    if op == "push":
        remote = FakeRemote()
        sync_engine.push(filters.scan(Path(req["home"]), warn=lambda m: None), remote, key, "py-device")
        return list(remote.rows.values())
    if op == "restore":
        plan = restore.plan_sync_down(FakeRemote(req["rows"]), key, Path(req["target"]))
        result = restore.apply_sync_down(plan, req["prefer"], Path(req["config_dir"]), "pull")
        return {"written": result.files_written, "snapshot": str(result.snapshot)}
    if op == "undo":
        result = backups.undo(Path(req["config_dir"]), req.get("name"))
        return {"restored": result.restored, "removed": result.removed, "verified": result.verified}
    raise ValueError(op)

json.dump(handle(json.load(sys.stdin)), sys.stdout)
`

export async function pythonAvailable(): Promise<boolean> {
  try {
    await access(PYTHON_BIN)
    await access(join(PYTHON_SRC, 'orca_sync', 'crypto.py'))
    return true
  } catch {
    return false
  }
}

/** Run one bridge request in an isolated interpreter (`-I`) from a scratch cwd. */
export function callPython<T>(request: Record<string, unknown>, cwd: string): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(
      PYTHON_BIN,
      ['-I', '-c', BRIDGE, PYTHON_SRC],
      { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`python bridge failed: ${stderr || error.message}`))
          return
        }
        const reply: T = JSON.parse(stdout)
        resolvePromise(reply)
      }
    )
    child.stdin?.end(JSON.stringify(request))
  })
}

export const b64 = (data: Uint8Array): string => Buffer.from(data).toString('base64')
