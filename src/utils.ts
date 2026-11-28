import {
  INTERFACE_0_USAGE,
  INTERFACE_0_USAGE_PAGE,
  PID,
  RAW_POSITION_MAX,
  RAW_TORQUE_MAX,
  VID,
} from "./constants";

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

/**
 * Converts raw position value to degrees.
 *
 * @param rawPosition - The raw position value from the device.
 * @param motionRange - The configured motion range in degrees.
 * @returns The position in degrees.
 */
export function convertPositionToDegrees(
  rawPosition: number,
  motionRange = 900,
): number {
  return (rawPosition * motionRange) / (2 * RAW_POSITION_MAX);
}

/**
 * Normalizes raw torque value to a [-100, 100] range.
 *
 * @param rawTorque - The raw torque value from the device.
 * @returns The normalized torque value between -100 and 100.
 */
export function normalizeTorque(rawTorque: number): number {
  return (rawTorque * 100) / RAW_TORQUE_MAX;
}

export function isTargetDevice(device: HIDDevice): boolean {
  return (
    device.vendorId === VID &&
    device.productId === PID &&
    device.collections.some(
      (c) =>
        c.usagePage === INTERFACE_0_USAGE_PAGE && c.usage === INTERFACE_0_USAGE,
    )
  );
}

export function clamp(val: number, min: number, max: number): number {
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
