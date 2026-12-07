"use strict"
const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { spawnSync } = require("node:child_process")
const assert = require("node:assert/strict")
const root = path.resolve(__dirname, "..")
const version = require("../package.json").version
const release = path.join(root, "release", "AuraDesk-" + version)
const archive = path.join(release, "resources", "app.asar")
const executable = path.join(release, "AuraDesk.exe")
const runId = "release-runtime-" + Date.now() + "-" + process.pid
const fixture = path.join(root, "work", runId)
const out = path.join(root, "verification", "release-runtime")
const runOutput = path.join(out, runId)
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"))
const samePath = (a, b) => typeof a === "string" && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
const flags = ["--no-sandbox", "--disable-gpu"]
const entries = [
  ["main-smoke.cjs", "smoke-packaged.json"],
  ["theme-ui.cjs", path.join("theme", "packaged-result.json")],
  ["aux-ui.cjs", "aux-ui-result.json"]
]

function run () {
  fs.mkdirSync(runOutput, { recursive: true })
  const latest = path.join(out, "result.json")
  if (fs.existsSync(latest)) fs.copyFileSync(latest, path.join(runOutput, "previous-result.json"))
  const summary = { ok: false, runId, version, executable, archive, fixture, testHarnessFlags: flags,
    note: "Test-only flags apply to isolated fixtures; installed startup is verified separately.", results: [] }
  try {
    summary.executableSha256 = hash(executable)
    summary.archiveSha256 = hash(archive)
    summary.testSha256 = Object.fromEntries(["release-runtime.cjs", "fixture-preload.cjs", ...entries.map(([entry]) => entry)]
      .map((entry) => [entry, hash(path.join(root, "tests", entry))]))
    const deploymentFile = path.join(root, "verification", "deployment-result.json")
    const deployment = fs.existsSync(deploymentFile) ? readJson(deploymentFile) : null
    const build = readJson(path.join(root, "verification", "build-result.json"))
    assert.equal(build.version, version)
    const installedArchive = path.join(build.installed, "resources", "app.asar")
    const baseline = hash(installedArchive) === build.originalSha256
      ? installedArchive
      : path.join(deployment.backup, "app.asar")
    const baselineHash = hash(baseline)
    assert.equal(baselineHash, build.originalSha256,
      "Baseline must match this build's pre-update archive")
    assert.notEqual(baselineHash, summary.archiveSha256, "Baseline must be the pre-update application")
    summary.baseline = baseline
    summary.baselineSha256 = baselineHash

    // Keep every shipped runtime resource; only the fixture's entry point changes.
    fs.cpSync(release, fixture, { recursive: true,
      filter: (source) => path.relative(release, source) !== path.join("resources", "app.asar") })
    const appDir = path.join(fixture, "resources", "app")
    fs.mkdirSync(appDir, { recursive: true })
    fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({
      name: "auradesk-runtime-check", version: "1.0.0", main: "main.cjs"
    }))
    const bootstrap = [
      "const fs = require('node:fs')",
      "const path = require('node:path')",
      "const crypto = require('node:crypto')",
      "const { app } = require('electron')",
      "const output = process.env.AURADESK_CHECK_OUTPUT",
      "const entry = process.env.AURADESK_CHECK_ENTRY",
      "const archive = process.env.AURADESK_CHECK_ARCHIVE",
      "const profile = process.env.AURADESK_CHECK_PROFILE",
      "const write = fs.writeFileSync",
      "process.on('uncaughtException', error => { write(path.join(output, 'bootstrap-error.txt'), error.stack || error.message); app.exit(1) })",
      "const hash = file => crypto.createHash('sha256').update(require('original-fs').readFileSync(file)).digest('hex')",
      "fs.writeFileSync(path.join(output, 'bootstrap.txt'), 'JavaScript bootstrap reached')",
      "app.setName('auradesk-runtime-check')",
      // Tests set userData themselves; keep every case inside this run's profile.
      "const setPath = app.setPath.bind(app)",
      "app.setPath = (name, value) => setPath(name, name === 'userData' ? profile : value)",
      "app.setPath('userData', profile)",
      "const source = path.join(process.env.AURADESK_CHECK_ROOT, 'verification')",
      "fs.writeFileSync = function (file, ...args) {",
      "  if (typeof file === 'string') {",
      "    const relative = path.relative(source, file)",
      "    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {",
      "      file = path.join(output, relative)",
      "      fs.mkdirSync(path.dirname(file), { recursive: true })",
      "    }",
      "  }",
      "  return write.call(this, file, ...args)",
      "}",
      "const runtimeInfo = { versions: process.versions, execPath: process.execPath, argv: process.argv,",
      "  isPackaged: app.isPackaged, isDefaultApp: !!process.defaultApp, entry, archive, profile,",
      "  executableSha256: hash(process.execPath), archiveSha256: hash(archive), entrySha256: hash(entry),",
      "  sandboxDisabled: app.commandLine.hasSwitch('no-sandbox'), gpuDisabled: app.commandLine.hasSwitch('disable-gpu') }",
      "write(path.join(output, 'runtime.json'), JSON.stringify(runtimeInfo, null, 2))",
      "console.log('RUNTIME ' + JSON.stringify(runtimeInfo))",
      "require(entry)"
    ].join("\n")
    fs.writeFileSync(path.join(appDir, "main.cjs"), bootstrap)
    const runtime = path.join(fixture, "AuraDesk.exe")
    assert.equal(hash(runtime), summary.executableSha256)
    for (const [entry, expectedReport] of entries) {
      const name = path.basename(entry, ".cjs")
      const output = path.join(runOutput, name)
      fs.mkdirSync(output, { recursive: true })
      const profile = path.join(fixture, "profiles", name)
      fs.mkdirSync(profile, { recursive: true })
      const entryPath = path.join(root, "tests", entry)
      const args = [...flags, "--packaged", "--tag=runtime", "--app-root=" + archive,
        "--baseline-root=" + baseline, "--user-data-dir=" + profile,
        "--enable-logging=file", "--log-file=" + path.join(output, "chromium.log")]
      const env = { ...process.env, AURADESK_CHECK_ROOT: root, AURADESK_CHECK_ARCHIVE: archive,
        AURADESK_CHECK_OUTPUT: output, AURADESK_CHECK_ENTRY: entryPath, AURADESK_CHECK_PROFILE: profile }
      delete env.ELECTRON_RUN_AS_NODE
      const log = path.join(output, "run.log")
      const descriptor = fs.openSync(log, "w")
      const startedAt = new Date().toISOString()
      let child
      try {
        // File handles retain diagnostics without pipe-based subprocess capture.
        child = spawnSync(runtime, args, { cwd: root, env, stdio: ["ignore", descriptor, descriptor],
          timeout: 65000, windowsHide: true })
      } finally {
        fs.closeSync(descriptor)
      }
      let runtimeInfo = null, report = null
      const reportPath = path.join(output, expectedReport)
      try { runtimeInfo = readJson(path.join(output, "runtime.json")) } catch {}
      try { report = readJson(reportPath) } catch {}
      const bootstrapReached = fs.existsSync(path.join(output, "bootstrap.txt"))
      const ok = child.status === 0 && !child.error && report?.ok === true && bootstrapReached &&
        runtimeInfo?.isPackaged === true && samePath(runtimeInfo.execPath, runtime) &&
        samePath(runtimeInfo.entry, entryPath) && samePath(runtimeInfo.archive, archive) &&
        runtimeInfo.executableSha256 === summary.executableSha256 &&
        runtimeInfo.archiveSha256 === summary.archiveSha256 && runtimeInfo.entrySha256 === summary.testSha256[entry] &&
        runtimeInfo.sandboxDisabled === true && runtimeInfo.gpuDisabled === true &&
        args.every((arg) => runtimeInfo.argv?.includes(arg)) &&
        (name !== "main-smoke" || samePath(report.appRoot, archive))
      summary.results.push({ name, ok, startedAt, finishedAt: new Date().toISOString(),
        executable: runtime, args, exitCode: child.status, signal: child.signal,
        error: child.error?.message || null, timedOut: child.error?.code === "ETIMEDOUT", bootstrapReached,
        runtime: runtimeInfo, report: reportPath, reportSha256: report ? hash(reportPath) : null, log })
      console.log((ok ? "PASS: " : "FAIL: ") + name + " on Electron " + (runtimeInfo?.versions.electron || "unknown"))
      if (!ok) {
        if (child.error && child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" })
        console.error("Exit: " + child.status + "; diagnostics: " + log)
        break
      }
    }
    assert.equal(hash(runtime), summary.executableSha256)
    assert.equal(hash(executable), summary.executableSha256)
    assert.equal(hash(archive), summary.archiveSha256)
    assert.equal(hash(baseline), summary.baselineSha256)
    for (const [entry, expected] of Object.entries(summary.testSha256)) {
      assert.equal(hash(path.join(root, "tests", entry)), expected, "Test changed during verification: " + entry)
    }
    summary.releaseUnchanged = true
    summary.ok = summary.results.length === entries.length && summary.results.every((item) => item.ok)
  } catch (error) {
    summary.error = error.stack || error.message
    console.error(error)
  } finally {
    summary.checkedAt = new Date().toISOString()
    fs.writeFileSync(path.join(runOutput, "result.json"), JSON.stringify(summary, null, 2))
    fs.writeFileSync(latest, JSON.stringify(summary, null, 2))
    if (!summary.ok) process.exitCode = 1
  }
}
run()
