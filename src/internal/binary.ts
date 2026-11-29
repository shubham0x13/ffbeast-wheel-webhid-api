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
    private readonly view: DataView,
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
 * Throws a `RangeError` unless `value` is finite. `DataView` setters would
 * silently write `NaN` as 0.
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
 * Rounds `value` and clamps it to `[min, max]`. `DataView` integer setters
 * would truncate fractions instead.
 *
 * @throws RangeError if `value` is not finite.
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
