import { createRequire } from "module";
import type { PuppeteerNode } from "puppeteer";

// Puppeteer is an ES module, which Jest can't load. Node.js can, so ask for its
// own `require` instead of the one from Jest.
const nodeModule = process.getBuiltinModule("module") as {
  createRequire: typeof createRequire;
};

const puppeteer: PuppeteerNode =
  nodeModule.createRequire(__filename)("puppeteer").default;

export default puppeteer;
