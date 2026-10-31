import { expect, test } from "bun:test";
import { encodeResult } from "./prism-runtime";

test("binary response transport preserves the encoding needed to recover every byte", () => {
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const wire = encodeResult({ kind: "response", status: 200, headers: [["content-type", "image/webp"]], body: bytes.toString("base64"), body_encoding: "base64" });
  const separator = wire.indexOf("\n", 4);
  const envelope = JSON.parse(wire.slice(4, separator));
  const received = envelope.body_encoding === "base64" ? Buffer.from(wire.slice(separator + 1), "base64") : Buffer.from(wire.slice(separator + 1));
  expect(received).toEqual(bytes);
});

test("text responses remain plain UTF-8", () => {
  const wire = encodeResult({ kind: "response", status: 200, headers: [], body: "Données techniques — été" });
  const separator = wire.indexOf("\n", 4);
  expect(JSON.parse(wire.slice(4, separator)).body_encoding).toBeUndefined();
  expect(wire.slice(separator + 1)).toBe("Données techniques — été");
});
