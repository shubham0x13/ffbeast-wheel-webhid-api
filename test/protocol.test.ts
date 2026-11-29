import { describe, expect, it } from "vitest";

import { FieldType, writeSettingValue } from "../src/internal/protocol";

function write(
  type: FieldType,
  value: number,
): { view: DataView; stored: number } {
  const view = new DataView(new ArrayBuffer(8));
  const stored = writeSettingValue(view, 1, type, value);
  return { view, stored };
}

describe("writeSettingValue", () => {
  it.each([
    [FieldType.Int8, -1.4, -1, [0xff]],
    [FieldType.Int8, 200, 127, [0x7f]],
    [FieldType.Uint8, 1.5, 2, [0x02]],
    [FieldType.Uint8, -3, 0, [0x00]],
    [FieldType.Int16, -2, -2, [0xfe, 0xff]],
    [FieldType.Int16, 40000, 32767, [0xff, 0x7f]],
    [FieldType.Uint16, 1080, 1080, [0x38, 0x04]],
    [FieldType.Uint16, 70000, 65535, [0xff, 0xff]],
  ])(
    "writes %s value %s as %s, little-endian at the offset",
    (type, value, stored, bytes) => {
      const result = write(type, value);

      expect(result.stored).toBe(stored);
      const written = new Uint8Array(result.view.buffer, 1, bytes.length);
      expect([...written]).toEqual(bytes);
      expect(result.view.getUint8(0)).toBe(0);
    },
  );

  it("writes float values with float32 precision", () => {
    const { view, stored } = write(FieldType.Float32, 0.1);

    expect(stored).toBe(Math.fround(0.1));
    expect(view.getFloat32(1, true)).toBe(Math.fround(0.1));
  });

  it.each([FieldType.Int8, FieldType.Uint16, FieldType.Float32])(
    "rejects non-finite values for type %s",
    (type) => {
      expect(() => write(type, Number.NaN)).toThrow(RangeError);
      expect(() => write(type, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    },
  );
});
