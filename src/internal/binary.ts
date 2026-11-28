/**
 * Helpers for reading and writing packed binary report data.
 *
 * @internal
 * @module
 */

/**
 * Helper to read packed C-structs sequentially.
 * Eliminates the need to manually track byte offsets.
 * @internal
 */
export class StructReader {
  constructor(
    private view: DataView,
    private offset = 0,
  ) {}

  u8() {
    return this.view.getUint8(this.offset++);
  }

  i8() {
    return this.view.getInt8(this.offset++);
  }

  u16() {
    const val = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return val;
  }

  i16() {
    const val = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return val;
  }

  u32() {
    const val = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return val;
  }

  array<T>(len: number, fn: () => T): T[] {
    return Array.from({ length: len }, fn);
  }
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(val, max));
}

/**
 * Throws a `RangeError` unless `value` is a finite number.
 *
 * @remarks
 * `DataView` setters silently write `NaN` as `0`, so non-finite input must be
 * rejected before it reaches a report buffer.
 *
 * @internal
 */
export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(
      `${name} must be a finite number, received ${String(value)}`,
    );
  }
}

/**
 * Rounds `value` to the nearest integer and clamps it to `[min, max]`.
 *
 * @remarks
 * `DataView` integer setters truncate fractions (e.g. `1.9` is written as `1`),
 * so values are rounded explicitly first.
 *
 * @throws RangeError if `value` is not a finite number.
 * @internal
 */
export function toClampedInt(
  value: number,
  min: number,
  max: number,
  name: string,
): number {
  assertFinite(value, name);
  return clamp(Math.round(value), min, max);
}
