import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(
  new URL("../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

/** The text of one top-level job, from its key to the next job's key. */
function job(name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name} is missing`);
  const next = workflow.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/);
  return next < 0 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
}

test("publishes only the single candidate image that passed every test and the container smoke test", () => {
  const image = job("image");
  const publish = job("publish");
  assert.equal(workflow.match(/docker\/build-push-action@[0-9a-f]{40} # v\d+\.\d+\.\d+/g)?.length, 1);
  assert.match(image, /docker\/build-push-action@[0-9a-f]{40} # v\d+\.\d+\.\d+/);
  assert.match(image, /load: true/);
  assert.match(image, /push: false/);
  assert.match(image, /EXPECTED_IMAGE_ID: \$\{\{ steps\.candidate\.outputs\.imageid \}\}/);
  assert.ok(image.indexOf("Smoke-test candidate image") < image.indexOf("docker save"));
  assert.ok(image.indexOf("assert-retired-handoff.mjs") > image.indexOf("Smoke-test candidate image"));
  assert.ok(image.indexOf("assert-retired-handoff.mjs") < image.indexOf("docker save"));
  assert.doesNotMatch(image, /docker push/);

  assert.match(publish, /needs: \[scope, verify, browser, migration-compatibility, image\]/);
  assert.doesNotMatch(publish, /always\(\)/);
  assert.doesNotMatch(publish, /build-push-action/);
  assert.match(publish, /sha256sum --check --strict/);
  assert.match(publish, /= "\$EXPECTED_IMAGE_ID"/);
  assert.match(publish, /source_image_id=.*docker image inspect/);
  assert.ok(publish.indexOf("docker load") < publish.indexOf('docker push "$target"'));
});

test("promotes the digest main published to production without rebuilding it", () => {
  const publish = job("publish");
  const promote = job("promote");
  assert.ok(publish.indexOf('docker push "$target"') < publish.indexOf("Record the digest the registry stored"));

  assert.match(promote, /needs\.scope\.outputs\.mode == 'tested'/);
  // The tag alone is not trusted: the attestation must name main and the tested commit.
  assert.match(promote, /inspect --raw "\$IMAGE:sha-\$\{TESTED_SHA::7\}"/);
  assert.match(promote, /--source-ref refs\/heads\/main \\\n +--source-digest "\$TESTED_SHA" \\\n +--signer-workflow "\$SIGNER"/);
  assert.match(promote, /PUBLISHED: \$\{\{ steps\.tested\.outputs\.digest \}\}/);
  assert.match(promote, /source="\$IMAGE@\$PUBLISHED"/);
  assert.doesNotMatch(promote, /main-\$\{TESTED_SHA/);
  assert.match(promote, /imagetools create --prefer-index=false/);
  assert.match(promote, /tag_shows "\$target" "sha256:\$source_digest"/);
  assert.doesNotMatch(promote, /build-push-action/);
});

test("triggers the production Dokploy deployment only after the gate passed", () => {
  const gate = job("gate");
  const deploy = job("deploy");
  assert.match(gate, /needs: \[scope, verify, browser, migration-compatibility, image, publish, promote\]/);
  assert.match(deploy, /needs: gate/);
  assert.match(deploy, /github\.ref == 'refs\/heads\/production'/);
  assert.match(deploy, /DOKPLOY_DEPLOY_HOOK: \$\{\{ secrets\.DOKPLOY_DEPLOY_HOOK \}\}/);
  assert.match(deploy, /--user-agent 'DokployDeployHook\/1\.0'/);
  assert.match(deploy, /Dokploy did not accept the production deployment request/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
});

test("tags every published and promoted image sha-<sha7>, the tag a release finds it by", () => {
  const publish = job("publish");
  const promote = job("promote");
  const scan = job("scan");
  assert.match(publish, /sha_tag="\$IMAGE:sha-\$\{GITHUB_SHA::7\}"/);
  assert.match(promote, /already names sha256:\$existing, not the tested image; it is not moved/);
  assert.match(promote, /--tag "\$IMAGE:sha-\$\{GITHUB_SHA::7\}" "\$source"/);
  assert.match(promote, /for target in "\$IMAGE:production" "\$IMAGE:production-\$\{GITHUB_SHA::7\}" "\$IMAGE:sha-\$\{GITHUB_SHA::7\}"; do/);
  assert.match(scan, /needs: publish/);
  assert.match(scan, /imaj-tarama\.yml@[0-9a-f]{40} # v\d+\.\d+\.\d+/);
  // One code scanning category per branch; a category per commit would keep its alerts open for good.
  assert.match(scan, /etiketler: \$\{\{ github\.ref_name \}\}/);
  assert.doesNotMatch(job("gate"), /scan/);
});

/** Every copy of a shell function in the workflow (each step runs in its own shell). */
function shellFunctions(name) {
  return [...workflow.matchAll(new RegExp(`^ {10}${name}\\(\\) \\{\\n[\\s\\S]*?^ {10}\\}\\n`, "gm"))].map((m) => m[0]);
}

/** Runs `call` with a docker that gives `answers` in turn ("ok", "stale" or an error text); the last one repeats. */
function runWithRegistry(name, call, answers) {
  const directory = mkdtempSync(join(tmpdir(), "registry-"));
  try {
    const script = `set -euo pipefail
sleep() { :; }
docker() {
  echo x >>"$RUNNER_TEMP/calls"
  local n; n=$(grep -c x "$RUNNER_TEMP/calls")
  (( n <= \${#ANSWERS[@]} )) || n=\${#ANSWERS[@]}
  if [[ \${ANSWERS[n-1]} == ok ]]; then printf manifest; elif [[ \${ANSWERS[n-1]} == stale ]]; then printf old; else echo "\${ANSWERS[n-1]}" >&2; return 1; fi
}
ANSWERS=("$@")
${shellFunctions(name)[0]}
${call}
`;
    const run = spawnSync("bash", ["-c", script, "bash", ...answers], {
      encoding: "utf8",
      env: { ...process.env, RUNNER_TEMP: directory },
    });
    return {
      status: run.status,
      output: run.stdout.trim(),
      calls: readFileSync(join(directory, "calls"), "utf8").trim().split("\n").length,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const NOT_FOUND = "ERROR: r:t: not found";
const UNAVAILABLE = "ERROR: r:t: 503 Service Unavailable";

test("takes a tag as missing only when the registry says not found", () => {
  assert.equal(new Set(shellFunctions("tag_exists")).size, 1);
  const call = "if tag_exists r:t; then echo yes; else echo no; fi";
  assert.deepEqual(runWithRegistry("tag_exists", call, ["ok"]), { status: 0, output: "yes", calls: 1 });
  assert.deepEqual(runWithRegistry("tag_exists", call, [NOT_FOUND]), { status: 0, output: "no", calls: 1 });
  assert.deepEqual(runWithRegistry("tag_exists", call, [UNAVAILABLE, "ok"]), { status: 0, output: "yes", calls: 2 });
  assert.deepEqual(runWithRegistry("tag_exists", call, [UNAVAILABLE]), { status: 1, output: "", calls: 3 });
  assert.doesNotMatch(workflow, /imagetools inspect --raw "[^"]+" >\/dev\/null 2>&1/);
});

test("reads a tag it just pushed again while GHCR shows the old one, and stops on any other error", () => {
  assert.equal(shellFunctions("tag_shows").length, 2);
  assert.equal(new Set(shellFunctions("tag_shows")).size, 1);
  // The fake registry answers "manifest" for "ok" and "old" for "stale".
  const tag = (...answers) => runWithRegistry("tag_shows", `stale=0
tag_shows r:t ${sha256("manifest")} 2>&1`, answers);
  assert.deepEqual(tag("ok"), { status: 0, output: "", calls: 1 });
  const late = tag("stale", NOT_FOUND, "ok");
  assert.equal(late.status, 0);
  assert.equal(late.calls, 3);
  const never = tag("stale");
  assert.equal(never.status, 1);
  assert.equal(never.calls, 7);
  assert.ok(never.output.endsWith(`(read 7 of 7): expected ${sha256("manifest")}, got ${sha256("old")}`));
  const unavailable = tag(UNAVAILABLE);
  assert.equal(unavailable.status, 1);
  assert.equal(unavailable.calls, 1);
  // The seven reads are shared by the tags of one step.
  const both = runWithRegistry("tag_shows", `stale=0
for t in 1 2; do tag_shows r:$t ${sha256("manifest")} 2>&1; done`, ["stale", "stale", "ok", "stale"]);
  assert.equal(both.status, 1);
  assert.equal(both.calls, 8);
});

/** The shell script of one named step. */
function stepScript(name) {
  const step = workflow.slice(workflow.indexOf(`      - name: ${name}\n`));
  const body = step.slice(step.indexOf("        run: |\n") + "        run: |\n".length);
  return body.match(/^(?: {10}.*\n|\n)+/)[0].replace(/^ {10}/gm, "");
}

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

test("pushes nothing when sha-<sha7> already names another image", () => {
  /** Publishes the image `candidate` while the registry's sha tag holds `existing` ("" when missing). */
  const publish = (existing) => {
    const script = `docker() {
  case "$1 $2" in
    "image inspect") echo "$CANDIDATE_ID" ;;
    "image tag") ;;
    "buildx imagetools") if [[ -n $EXISTING ]]; then printf %s "$EXISTING"; else echo "ERROR: $5: not found" >&2; return 1; fi ;;
    push*) echo "push $2" ;;
    *) echo "unexpected: $*" >&2; return 9 ;;
  esac
}
${stepScript("Publish the verified image without rebuilding")}`;
    const run = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH, IMAGE: "r", BRANCH: "main", GITHUB_SHA: "a".repeat(40), CANDIDATE_IMAGE: "r:candidate",
        CANDIDATE_ID: sha256("candidate"), EXISTING: existing,
      },
    });
    return { status: run.status, pushed: run.stdout.trim(), error: run.stderr.trim() };
  };
  const all = "push r:main\npush r:main-aaaaaaa\npush r:sha-aaaaaaa";
  assert.deepEqual(publish(""), { status: 0, pushed: all, error: "" });
  assert.deepEqual(publish("candidate"), { status: 0, pushed: all, error: "" });
  const rebuilt = publish("first image");
  assert.equal(rebuilt.status, 1);
  assert.equal(rebuilt.pushed, "");
  assert.match(rebuilt.error, /^r:sha-aaaaaaa zaten var; değişmez etiket yeniden yazılmaz/);
});

/**
 * Runs the scope step for a tree that the main commits `onMain` have. `looks` is what GitHub answers
 * each time the runs are listed, the last one repeats: the run's status (null: no run) and its jobs.
 * `failing` names what cannot be read ("log", "runs", "jobs").
 */
function scope({ event = "push", ref = "refs/heads/production", base = "", onMain = ["b"], looks = [], failing = "" }) {
  const directory = mkdtempSync(join(tmpdir(), "scope-"));
  try {
    const script = `git() {
  case "$1" in
    rev-parse) echo tree ;;
    log) [[ $FAILING != log ]] || return 128; echo "${"c".repeat(40)} other"; for c in $ON_MAIN; do echo "$c tree"; done ;;
    *) echo "unexpected: git $*" >&2; return 9 ;;
  esac
}
sleep() { SECONDS=$(( SECONDS + $1 )); }
gh() {
  local answer
  case "$2" in
    */ci.yml/runs?head_sha=*"&branch=main&event=push&"*) answer=runs ;;
    */jobs?filter=all*) answer=jobs ;;
    *) echo "unexpected: gh $*" >&2; return 9 ;;
  esac
  echo "$answer" >>"$CALLS"
  if [[ $answer == "$FAILING" ]]; then echo '{"message":"down"}'; echo "gh: HTTP 503" >&2; return 1; fi
  jq -r --argjson look "$(grep -c runs "$CALLS")" "(.[\\$look - 1] // last).$answer | $4" <<<"$ANSWERS"
}
${stepScript("Choose the mode and the jobs")}`;
    const reply = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH, GITHUB_REPOSITORY: "o/r", EVENT: event, REF: ref, BASE_REF: base, FULL_CI_LABEL: "false",
        GITHUB_OUTPUT: join(directory, "output"), GITHUB_STEP_SUMMARY: join(directory, "summary"), CALLS: join(directory, "calls"),
        ON_MAIN: onMain.map((c) => c.repeat(40)).join(" "), FAILING: failing,
        ANSWERS: JSON.stringify(looks.map(([status, jobs = []]) => ({
          runs: { workflow_runs: status === null ? [] : [{ id: 7, status, run_attempt: 1, conclusion: conclusionOf(status, jobs) }] },
          jobs: { jobs: jobs.map(([conclusion, name]) => ({ conclusion, name })) },
        }))),
      },
    });
    const read = (name) => (existsSync(join(directory, name)) ? readFileSync(join(directory, name), "utf8").trim().split("\n") : []);
    const output = Object.fromEntries(read("output").map((line) => line.split("=")));
    return { status: reply.status, mode: output.mode, tested: output["tested-sha"], calls: read("calls"), error: reply.stderr };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** A run's own result: null while it is going, else its last attempt's. */
const conclusionOf = (status, jobs) => (status === "completed" ? (jobs.at(-1)?.[0] ?? "failure") : null);

const GREEN = [["success", "publish"], ["success", "gate"]];
const RED = [["failure", "publish"], ["failure", "gate"]];

const PROMOTED = [0, "tested", "b".repeat(40)];
const STOPPED = [1, undefined, undefined];
const chosen = ({ status, mode, tested }) => [status, mode, tested];
const looked = ({ calls }) => calls.filter((call) => call === "runs").length;

test("promotes a tree whose main run was green once, whatever the run's own result is", () => {
  assert.deepEqual(chosen(scope({ looks: [["completed", GREEN]] })), PROMOTED);
  assert.deepEqual(chosen(scope({ looks: [["completed", [...GREEN, ...RED]]] })), PROMOTED);
  // publish and gate are green, only the scan is still going.
  const scanning = scope({ looks: [["in_progress", GREEN]] });
  assert.deepEqual([chosen(scanning), looked(scanning)], [PROMOTED, 1]);
});

test("a production push stops when main has its tree but no green run of it", () => {
  const failed = scope({ looks: [["completed", RED]] });
  assert.deepEqual([chosen(failed), looked(failed)], [STOPPED, 1]);
  assert.match(failed.error, /main has this tree, but no run of it is green: stopped, nothing is rebuilt.* gh workflow run ci\.yml --ref production/);
  // GitHub may list a run late: an empty list is read again for 5 minutes.
  const late = scope({ looks: [[null], [null], ["in_progress"], ["completed", GREEN]] });
  assert.deepEqual([chosen(late), looked(late)], [PROMOTED, 4]);
  const missing = scope({ looks: [[null]] });
  assert.deepEqual([chosen(missing), looked(missing)], [STOPPED, 6]);
  assert.match(missing.error, /GitHub lists no run of it: stopped/);
  // A run still going is waited for, 30 minutes at most.
  const waited = scope({ looks: [["queued"], ["in_progress"], ["completed", GREEN]] });
  assert.deepEqual([chosen(waited), looked(waited)], [PROMOTED, 3]);
  const red = scope({ looks: [["in_progress"], ["completed", RED]] });
  assert.deepEqual([chosen(red), looked(red)], [STOPPED, 2]);
  const slow = scope({ looks: [["in_progress"]] });
  assert.deepEqual(chosen(slow), STOPPED);
  assert.ok(looked(slow) >= 30 && looked(slow) <= 32, `${looked(slow)}`);
  assert.match(slow.error, /still going after 30 minutes: stopped/);
});

test("a production push stops when git or GitHub cannot be read", () => {
  for (const failing of ["runs", "jobs"]) {
    const unread = scope({ looks: [["completed", GREEN]], failing });
    assert.deepEqual(chosen(unread), STOPPED);
    assert.equal(unread.calls.filter((call) => call === failing).length, 3);
    assert.match(unread.error, /gh: HTTP 503/);
    assert.match(unread.error, /whether main tested this tree could not be read: stopped, nothing is rebuilt/);
  }
  assert.deepEqual(chosen(scope({ looks: [["completed", GREEN]], failing: "log" })), STOPPED);
});

test("a tree main never had, and any pull request, still runs everything", () => {
  const FULL = [0, "full", undefined];
  // A hotfix straight on production does not need GitHub's answer.
  const hotfix = scope({ onMain: [], failing: "runs" });
  assert.deepEqual([chosen(hotfix), hotfix.calls], [FULL, []]);
  // The way out of a stop: a manual run on production.
  assert.deepEqual(chosen(scope({ event: "workflow_dispatch", looks: [["completed", RED]] })), FULL);
  // A pull request publishes nothing, so it neither stops nor waits.
  const pull = { event: "pull_request", ref: "refs/pull/1/merge", base: "production" };
  assert.deepEqual(chosen(scope({ ...pull, failing: "runs" })), FULL);
  for (const look of [["completed", RED], ["in_progress"], [null]]) {
    const run = scope({ ...pull, looks: [look] });
    assert.deepEqual([chosen(run), looked(run)], [FULL, 1]);
  }
});

test("only the commit production points to moves its tags or deploys", () => {
  assert.equal(shellFunctions("production_is_ours").length, 3);
  assert.equal(new Set(shellFunctions("production_is_ours")).size, 1);
  const ours = "a".repeat(40);
  /** Runs a step while production is at `head` ("" when GitHub does not answer); returns what it changed. */
  const step = (name, head, branch = "production") => {
    const directory = mkdtempSync(join(tmpdir(), "production-"));
    try {
      const script = `sleep() { :; }
gh() {
  [[ $2 == repos/o/r/git/ref/heads/production ]] || { echo "unexpected: gh $*" >&2; return 9; }
  if [[ -z $HEAD ]]; then echo "gh: HTTP 503" >&2; return 1; fi
  echo "$HEAD"
}
curl() { echo deploy >>"$CHANGES"; printf 200; }
docker() {
  case "$*" in
    "image inspect"*) echo "$PUBLISHED" ;;
    "image tag"*) ;;
    push*) echo "$2" >>"$CHANGES" ;;
    "buildx imagetools create"*) while (( $# )); do [[ $1 != --tag ]] || echo "$2" >>"$CHANGES"; shift; done ;;
    "buildx imagetools inspect"*:sha-*) [[ -e $CHANGES ]] || { echo "ERROR: $5: not found" >&2; return 1; }; printf manifest ;;
    "buildx imagetools inspect"*) printf manifest ;;
    *) echo "unexpected: docker $*" >&2; return 9 ;;
  esac
}
${stepScript(name)}`;
      const changes = join(directory, "changes");
      const run = spawnSync("bash", ["-c", script], {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH, RUNNER_TEMP: directory, GITHUB_STEP_SUMMARY: join(directory, "summary"), CHANGES: changes,
          IMAGE: "r", BRANCH: branch, CANDIDATE_IMAGE: "r:candidate", PUBLISHED: sha256("manifest"), DOKPLOY_DEPLOY_HOOK: "hook",
          GITHUB_REPOSITORY: "o/r", GITHUB_SHA: ours, HEAD: head,
        },
      });
      return { status: run.status, changed: existsSync(changes) ? readFileSync(changes, "utf8").trim().split("\n") : [], error: run.stderr };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  };
  const tags = ["r:production", "r:production-aaaaaaa", "r:sha-aaaaaaa"];
  for (const [name, changed] of [
    ["Promote the tested main image to production", tags],
    ["Publish the verified image without rebuilding", tags],
    ["Trigger the production Dokploy deployment", ["deploy"]],
  ]) {
    // The branch is where this run's commit is: a normal push, or a manual run on production.
    const current = step(name, ours);
    assert.deepEqual([current.status, current.changed], [0, changed], current.error);
    const older = step(name, "d".repeat(40));
    assert.deepEqual([older.status, older.changed], [1, []]);
    assert.match(older.error, /production is at d{40} now, not at a{40}/);
    const unread = step(name, "");
    assert.deepEqual([unread.status, unread.changed], [1, []]);
    assert.match(unread.error, /could not be read from GitHub: this run stops here/);
  }
  // A push to main does not ask where production is.
  assert.equal(step("Publish the verified image without rebuilding", "", "main").status, 0);
});
