import { RAW_POSITION_MAX, RAW_TORQUE_MAX } from "./constants";

/**
 * Converts raw position value to degrees.
 *
 * @param rawPosition - The raw position value from the device.
 * @param motionRange - The motion range configured on the device, in degrees
 * (see {@link EffectSettings.motionRange}).
 * @returns The position in degrees.
 */
export function convertPositionToDegrees(
  rawPosition: number,
  motionRange: number,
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
