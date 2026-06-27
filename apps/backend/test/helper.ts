// This file contains code that we reuse between our tests.
import * as test from "node:test";
import { buildApp } from "../src/app";

export type TestContext = {
  after: typeof test.after
}

// Automatically build and tear down our instance
async function build(t: TestContext) {
  const app = buildApp();
  await app.ready();

  // Tear down our app after we are done
  // eslint-disable-next-line no-void
  t.after(() => void app.close());

  return app;
}

export {
  build
};
