import { describe, expect, test } from "@jest/globals";
import { PassThrough } from "stream";
import winston from "winston";
import { createLogger, LoggerOptions } from "../src/logger";

describe("logger", () => {
  const capture = (options?: LoggerOptions) => {
    const stream = new PassThrough();
    const logger = createLogger(options);
    logger.clear().add(new winston.transports.Stream({ stream }));
    return { logger, output: () => String(stream.read() ?? "") };
  };

  test("writes the timestamp, label, level and message", () => {
    const { logger, output } = capture({ label: "my-label" });
    logger.info("hello");
    // eslint-disable-next-line no-control-regex
    const plain = output().replace(/\u001b\[\d+m/g, "");
    expect(plain).toMatch(
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+ my-label INFO hello\r?\n$/
    );
  });

  test("writes nothing when silent", () => {
    const { logger, output } = capture({ silent: true });
    logger.error("hidden");
    expect(output()).toBe("");
  });

  test("drops messages below the configured level", () => {
    const { logger, output } = capture({ level: "warn" });
    logger.info("hidden");
    logger.warn("visible");
    const written = output();
    expect(written).toContain("visible");
    expect(written).not.toContain("hidden");
  });
});
