import test from "node:test";
import assert from "node:assert/strict";
import { guardKey, cooldownSeconds } from "../src/features/scanner/scan-cooldown.ts";
test("share a domain cooldown across paths and never shorten it",()=>{
  assert.equal(guardKey("https://Example.com/abc?a=1"),guardKey("https://example.com/x"));
  assert.equal(cooldownSeconds("RATE_LIMITED",620),620);
  assert.equal(cooldownSeconds("PROXY_AUTH_FAILED",0),300);
  assert.equal(cooldownSeconds("ACCESS_DENIED",0),0);
});
