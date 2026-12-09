import { describe, test, expect } from "bun:test";
import { buildZipArchive } from "../../src/utils/zip";

describe("buildZipArchive", () => {
  test("creates a valid ZIP archive containing all entries", () => {
    const encoder = new TextEncoder();
    const entries = [
      { name: "hello.txt", data: encoder.encode("Hello ClipForge!") },
      { name: "nested/meta.json", data: encoder.encode('{"viral":true}') },
    ];

    const zip = buildZipArchive(entries);

    // Local file header signature PK\x03\x04
    expect(zip[0]).toBe(0x50);
    expect(zip[1]).toBe(0x4b);
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);

    // End of central directory signature PK\x05\x06
    const eocdIndex = zip.length - 22;
    expect(zip[eocdIndex]).toBe(0x50);
    expect(zip[eocdIndex + 1]).toBe(0x4b);
    expect(zip[eocdIndex + 2]).toBe(0x05);
    expect(zip[eocdIndex + 3]).toBe(0x06);

    const view = new DataView(zip.buffer);
    expect(view.getUint16(eocdIndex + 10, true)).toBe(2);

    const decoded = new TextDecoder().decode(zip);
    expect(decoded).toContain("hello.txt");
    expect(decoded).toContain("Hello ClipForge!");
    expect(decoded).toContain("nested/meta.json");
  });
});
