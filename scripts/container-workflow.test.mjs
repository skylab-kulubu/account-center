import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  assert.match(publish, /name: account-center-published-\$\{\{ github\.sha \}\}/);

  assert.match(promote, /needs\.scope\.outputs\.mode == 'tested'/);
  assert.match(promote, /name: account-center-published-\$\{\{ needs\.scope\.outputs\.tested-sha \}\}/);
  assert.match(promote, /run-id: \$\{\{ needs\.scope\.outputs\.tested-run-id \}\}/);
  assert.match(promote, /source="\$IMAGE@\$published"/);
  assert.doesNotMatch(promote, /main-\$\{TESTED_SHA/);
  assert.match(promote, /imagetools create --prefer-index=false/);
  assert.match(promote, /test "\$\(digest "\$target"\)" = "\$source_digest"/);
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

test("tags every published and promoted image sha-<sha7>, the tag a release finds it by (ADR 0103)", () => {
  const publish = job("publish");
  const promote = job("promote");
  const scan = job("scan");
  assert.match(publish, /sha_tag="\$IMAGE:sha-\$\{GITHUB_SHA::7\}"/);
  assert.match(publish, /it is not moved/);
  assert.match(promote, /already names sha256:\$existing, not the tested image; it is not moved/);
  assert.match(promote, /--tag "\$IMAGE:sha-\$\{GITHUB_SHA::7\}" "\$source"/);
  assert.match(promote, /for target in "\$IMAGE:production" "\$IMAGE:production-\$\{GITHUB_SHA::7\}" "\$IMAGE:sha-\$\{GITHUB_SHA::7\}"; do/);
  assert.match(scan, /needs: publish/);
  assert.match(scan, /imaj-tarama\.yml@[0-9a-f]{40} # v\d+\.\d+\.\d+/);
  // One code scanning category per branch; a category per commit would keep its alerts open for good.
  assert.match(scan, /etiketler: \$\{\{ github\.ref_name \}\}/);
  assert.doesNotMatch(job("gate"), /scan/);
});
