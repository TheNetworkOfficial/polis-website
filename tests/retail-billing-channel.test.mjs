import test from "node:test";
import assert from "node:assert/strict";
import { billingChannel, acceptsPublishableKey } from "../frontend/src/pages/plans-and-billing/scripts/billingChannel.mjs";

test("enables the retail website only with the dedicated switch and the exact canonical API and website", () => {
  const options = {apiBase:"https://api.polisapp.io/prod", origin:"https://polisapp.io", retail:true, review:false};
  const channel = billingChannel(options);
  assert.deepEqual(channel,{mode:"retail",prefix:"/api/retail-digital/commerce"});
  assert.equal(acceptsPublishableKey(channel,"pk_live_fixture"),true);
  assert.equal(acceptsPublishableKey(channel,"pk_test_fixture"),false);
  for (const variation of [{retail:false},{review:true},{origin:"https://polisapp.io.evil.test"},
    {apiBase:"https://api.polisapp.io"},{apiBase:"https://api.polisapp.io/staging"},{apiBase:"https://api.polisapp.io@evil.test"},{origin:"https://localhost"}]) {
    assert.equal(billingChannel({...options,...variation}),null);
  }
});
test("the isolated pilot retains its test key, local API and return path", () => {
  const options = {apiBase:"http://localhost:9000",origin:"https://polis.test",review:true,retail:false};
  const channel = billingChannel(options);
  assert.deepEqual(channel,{mode:"review",prefix:"/api/commerce"});
  assert.equal(acceptsPublishableKey(channel,"pk_live_fixture"),false);
  assert.equal(acceptsPublishableKey(channel,"pk_test_fixture"),true);
  assert.equal(billingChannel({...options,apiBase:"https://api.polisapp.io"}),null);
  assert.equal(acceptsPublishableKey(null,"pk_test_fixture"),false);
});
