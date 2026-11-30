/**
 * Report IDs, byte layouts and encoders/decoders for the wheel's vendor
 * interface. Layouts follow the packed structs in the reference `wheel_api.h`;
 * multi-byte values are little-endian.
 *
 * @internal
 * @module
 */
import { PID, VID } from "../constants";
import { SettingField } from "../enums";
import type {
  AdcSettings,
  DeviceState,
  DirectControl,
  EffectSettings,
  FirmwareLicense,
  GpioSettings,
  HardwareSettings,
} from "../types";
import { assertFinite, StructReader, toClampedInt } from "./binary";

/** Size of HID reports in bytes. */
export const REPORT_SIZE = 64;

/** HID usage page for interface 0. */
export const INTERFACE_0_USAGE_PAGE = 0xff72;

/** HID usage for interface 0. */
export const INTERFACE_0_USAGE = 0xa1;

/** Command identifiers in the first payload byte of a generic report. */
export enum ReportData {
  CommandReboot = 0x01,
  CommandSaveSettings = 0x02,
  CommandDfuMode = 0x03,
  CommandResetCenter = 0x04,
  DataOverrideData = 0x10,
  DataFirmwareActivationData = 0x13,
  DataSettingsFieldData = 0x14,
}

/**
 * Report IDs on the vendor interface (interface 0). The HID PID report IDs
 * from the reference header belong to the joystick interface and are omitted.
 */
export enum ReportType {
  HardwareSettingsFeature = 0x21,
  EffectSettingsFeature = 0x22,
  FirmwareLicenseFeature = 0x25,
  GpioSettingsFeature = 0xa1,
  AdcSettingsFeature = 0xa2,
  GenericInputOutput = 0xa3,
}

/** Wire types of setting values (the reference header's value wrappers). */
export enum FieldType {
  Int8,
  Uint8,
  Int16,
  Uint16,
  Float32,
}

/**
 * Wire type of each {@link SettingField}, from the reference `wheel_api.h`
 * structs and the FFBeast protocol page (`DynamicDampeningStrength`).
 */
export const FIELD_TYPE_MAP: Readonly<Record<SettingField, FieldType>> = {
  // EffectSettings
  [SettingField.MotionRange]: FieldType.Uint16,
  [SettingField.StaticDampeningStrength]: FieldType.Uint16,
  [SettingField.SoftStopDampeningStrength]: FieldType.Uint16,
  [SettingField.DynamicDampeningStrength]: FieldType.Uint16,
  [SettingField.TotalEffectStrength]: FieldType.Uint8,
  [SettingField.IntegratedSpringStrength]: FieldType.Uint8,
  [SettingField.SoftStopRange]: FieldType.Uint8,
  [SettingField.SoftStopStrength]: FieldType.Uint8,
  [SettingField.DirectXConstantDirection]: FieldType.Int8,
  [SettingField.DirectXSpringStrength]: FieldType.Uint8,
  [SettingField.DirectXConstantStrength]: FieldType.Uint8,
  [SettingField.DirectXPeriodicStrength]: FieldType.Uint8,

  // HardwareSettings
  [SettingField.EncoderCPR]: FieldType.Uint16,
  [SettingField.IGain]: FieldType.Uint16,
  [SettingField.PGain]: FieldType.Uint8,
  [SettingField.ForceEnabled]: FieldType.Uint8,
  [SettingField.DebugTorque]: FieldType.Uint8,
  [SettingField.AmplifierGain]: FieldType.Uint8,
  [SettingField.CalibrationMagnitude]: FieldType.Uint8,
  [SettingField.CalibrationSpeed]: FieldType.Uint8,
  [SettingField.PowerLimit]: FieldType.Uint8,
  [SettingField.BrakingLimit]: FieldType.Uint8,
  [SettingField.PositionSmoothing]: FieldType.Uint8,
  [SettingField.SpeedBufferSize]: FieldType.Uint8,
  [SettingField.EncoderDirection]: FieldType.Int8,
  [SettingField.ForceDirection]: FieldType.Int8,
  [SettingField.PolePairs]: FieldType.Uint8,

  // GpioExtensionSettings
  [SettingField.ExtensionMode]: FieldType.Uint8,
  [SettingField.PinMode]: FieldType.Uint8,
  [SettingField.ButtonMode]: FieldType.Uint8,
  [SettingField.SpiMode]: FieldType.Uint8,
  [SettingField.SpiLatchMode]: FieldType.Uint8,
  [SettingField.SpiLatchDelay]: FieldType.Uint8,
  [SettingField.SpiClkPulseLength]: FieldType.Uint8,

  // AdcExtensionSettings
  [SettingField.AdcSmoothing]: FieldType.Uint8,
  [SettingField.AdcToButtonLow]: FieldType.Uint8,
  [SettingField.AdcToButtonHigh]: FieldType.Uint8,
  [SettingField.AdcInvert]: FieldType.Uint8,
  [SettingField.AdcMinDeadZone]: FieldType.Uint16,
  [SettingField.AdcMaxDeadZone]: FieldType.Uint16,

  // Not in the reference structs; see SettingField.ResetCenterOnZ0.
  [SettingField.ResetCenterOnZ0]: FieldType.Uint8,
};

// ---------------------------------------------------------------------------
// Device identification
// ---------------------------------------------------------------------------

/** WebHID filter matching the wheel's vendor interface (interface 0). */
export const WHEEL_DEVICE_FILTER = {
  vendorId: VID,
  productId: PID,
  usagePage: INTERFACE_0_USAGE_PAGE,
  usage: INTERFACE_0_USAGE,
} as const satisfies HIDDeviceFilter;

/** Whether `device` exposes the wheel's vendor interface. */
export function isWheelDevice(device: HIDDevice): boolean {
  return (
    device.vendorId === WHEEL_DEVICE_FILTER.vendorId &&
    device.productId === WHEEL_DEVICE_FILTER.productId &&
    device.collections.some(
      (c) =>
        c.usagePage === WHEEL_DEVICE_FILTER.usagePage &&
        c.usage === WHEEL_DEVICE_FILTER.usage,
    )
  );
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/**
 * Returns the payload of a feature report. The WebHID spec allows the data to
 * start with the report ID; payloads are exactly {@link REPORT_SIZE} bytes, so
 * the length tells the layouts apart (a first-byte check is ambiguous: a
 * motion range of 802 is 0x0322).
 *
 * @throws Error if the payload is too short.
 */
export function featureReportPayload(
  view: DataView,
  reportId: number,
): DataView {
  const offset = view.byteLength > REPORT_SIZE ? 1 : 0;
  const length = view.byteLength - offset;

  if (length < REPORT_SIZE) {
    throw new Error(
      `Feature report 0x${reportId.toString(16)} is too short: expected ${REPORT_SIZE} bytes, received ${length}`,
    );
  }

  return new DataView(view.buffer, view.byteOffset + offset, length);
}

/** Decodes `EffectSettingsTypeDef`. */
export function parseEffectSettings(view: DataView): EffectSettings {
  const r = new StructReader(view);
  return {
    motionRange: r.u16(),
    staticDampeningStrength: r.u16(),
    softStopDampeningStrength: r.u16(),
    totalEffectStrength: r.u8(),
    integratedSpringStrength: r.u8(),
    softStopRange: r.u8(),
    softStopStrength: r.u8(),
    directXConstantDirection: r.i8(),
    directXSpringStrength: r.u8(),
    directXConstantStrength: r.u8(),
    directXPeriodicStrength: r.u8(),
    dynamicDampeningStrength: r.u16(),
  };
}

/** Decodes `HardwareSettingsTypeDef`. */
export function parseHardwareSettings(view: DataView): HardwareSettings {
  const r = new StructReader(view);
  return {
    encoderCPR: r.u16(),
    integralGain: r.u16(),
    proportionalGain: r.u8(),
    forceEnabled: r.u8(),
    debugTorque: r.u8(),
    amplifierGain: r.u8(),
    calibrationMagnitude: r.u8(),
    calibrationSpeed: r.u8(),
    powerLimit: r.u8(),
    brakingLimit: r.u8(),
    positionSmoothing: r.u8(),
    speedBufferSize: r.u8(),
    encoderDirection: r.i8(),
    forceDirection: r.i8(),
    polePairs: r.u8(),
  };
}

/** Decodes `GpioExtensionSettingsTypeDef`. */
export function parseGpioSettings(view: DataView): GpioSettings {
  const r = new StructReader(view);
  return {
    extensionMode: r.u8(),
    pinMode: r.array(10, () => r.u8()),
    buttonMode: r.array(32, () => r.u8()),
    spiMode: r.u8(),
    spiLatchMode: r.u8(),
    spiLatchDelay: r.u8(),
    spiClkPulseLength: r.u8(),
  };
}

/** Decodes `AdcExtensionSettingsTypeDef`. */
export function parseAdcSettings(view: DataView): AdcSettings {
  const r = new StructReader(view);
  return {
    rAxisMin: r.array(3, () => r.u16()),
    rAxisMax: r.array(3, () => r.u16()),
    rAxisSmoothing: r.array(3, () => r.u8()),
    rAxisToButtonLow: r.array(3, () => r.u8()),
    rAxisToButtonHigh: r.array(3, () => r.u8()),
    rAxisInvert: r.array(3, () => r.u8()),
  };
}

/** Decodes `FirmwareLicenseTypeDef`. */
export function parseFirmwareLicense(view: DataView): FirmwareLicense {
  const r = new StructReader(view);
  return {
    firmwareVersion: {
      releaseType: r.u8(),
      major: r.u8(),
      minor: r.u8(),
      patch: r.u8(),
    },
    serialKey: r.array(3, () => r.u32()),
    deviceId: r.array(3, () => r.u32()),
    isRegistered: r.u8(),
  };
}

/** The fields of {@link DeviceState} that come from the device. */
export type RawDeviceState = Omit<
  DeviceState,
  "positionDegrees" | "torqueNormalized"
>;

/** Whether an input report is the vendor interface's generic report. */
export function isGenericReport(reportId: number): boolean {
  return reportId === (ReportType.GenericInputOutput as number);
}

/** Decodes `DeviceStateTypeDef` from an input report (without report ID). */
export function parseDeviceState(view: DataView): RawDeviceState {
  const r = new StructReader(view);
  return {
    firmwareVersion: {
      releaseType: r.u8(),
      major: r.u8(),
      minor: r.u8(),
      patch: r.u8(),
    },
    isRegistered: r.u8(),
    position: r.i16(),
    torque: r.i16(),
  };
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/**
 * Creates a generic vendor report payload: {@link REPORT_SIZE} bytes whose
 * first byte is `command` (`DataReportTypeDef`).
 */
function dataReport(
  command: ReportData,
  write?: (view: DataView) => void,
): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(REPORT_SIZE);
  const view = new DataView(data.buffer);
  view.setUint8(0, command);
  write?.(view);
  return data;
}

/** Encodes a command without arguments (reboot, save, DFU, reset center). */
export function encodeCommand(command: ReportData): Uint8Array<ArrayBuffer> {
  return dataReport(command);
}

/**
 * Writes a setting value of the given wire type at `offset`.
 *
 * @returns The value as the device will store it.
 * @throws RangeError if `value` is not a finite number.
 */
export function writeSettingValue(
  view: DataView,
  offset: number,
  type: FieldType,
  value: number,
): number {
  switch (type) {
    case FieldType.Int8: {
      const v = toClampedInt(value, -0x80, 0x7f, "value");
      view.setInt8(offset, v);
      return v;
    }
    case FieldType.Uint8: {
      const v = toClampedInt(value, 0, 0xff, "value");
      view.setUint8(offset, v);
      return v;
    }
    case FieldType.Int16: {
      const v = toClampedInt(value, -0x8000, 0x7fff, "value");
      view.setInt16(offset, v, true);
      return v;
    }
    case FieldType.Uint16: {
      const v = toClampedInt(value, 0, 0xffff, "value");
      view.setUint16(offset, v, true);
      return v;
    }
    case FieldType.Float32:
      assertFinite(value, "value");
      view.setFloat32(offset, value, true);
      // float32 precision, as the device stores it.
      return view.getFloat32(offset, true);
    default: {
      // Adding a FieldType without handling it here is a type error.
      const unsupported: never = type;
      throw new Error(`Unsupported field type: ${String(unsupported)}`);
    }
  }
}

/**
 * Encodes a single setting (`FieldDataTypeDef`).
 *
 * @returns The report payload, and the value as the device will store it.
 * @throws RangeError if `field` is not a known setting, `index` is not an
 * integer in `[0, 255]` or `value` is not a finite number.
 */
export function encodeSetting(
  field: SettingField,
  index: number,
  value: number,
): { data: Uint8Array<ArrayBuffer>; storedValue: number } {
  if (!Object.hasOwn(FIELD_TYPE_MAP, field)) {
    throw new RangeError(
      `field must be a known SettingField, received ${String(field)}`,
    );
  }
  if (!Number.isInteger(index) || index < 0 || index > 0xff) {
    throw new RangeError(
      `index must be an integer in [0, 255], received ${String(index)}`,
    );
  }

  let storedValue = 0;
  const data = dataReport(ReportData.DataSettingsFieldData, (view) => {
    view.setUint8(1, field);
    view.setUint8(2, index);
    // FieldId and Index precede the value.
    storedValue = writeSettingValue(view, 3, FIELD_TYPE_MAP[field], value);
  });

  return { data, storedValue };
}

/**
 * Encodes `DirectControlTypeDef`.
 *
 * @throws RangeError if any value is not a finite number.
 */
export function encodeDirectControl(
  control: DirectControl,
): Uint8Array<ArrayBuffer> {
  return dataReport(ReportData.DataOverrideData, (view) => {
    view.setInt16(
      1,
      toClampedInt(control.springForce, -10000, 10000, "springForce"),
      true,
    );
    view.setInt16(
      3,
      toClampedInt(control.constantForce, -10000, 10000, "constantForce"),
      true,
    );
    view.setInt16(
      5,
      toClampedInt(control.periodicForce, -10000, 10000, "periodicForce"),
      true,
    );
    view.setUint8(7, toClampedInt(control.forceDrop, 0, 100, "forceDrop"));
  });
}

/**
 * Encodes a firmware activation key: three hexadecimal segments separated by
 * `-`, written as little-endian 32-bit values after the command byte.
 *
 * @remarks
 * Sent without the device type byte that the protocol page's
 * `FirmwareActivationTypeDef` declares; see `reference-cpp/README.md`.
 *
 * @throws Error if the key is malformed.
 */
export function encodeFirmwareActivation(
  license: string,
): Uint8Array<ArrayBuffer> {
  const segments = license.trim().split("-");

  if (segments.length !== 3) {
    throw new Error(
      'Invalid license format: expected 3 segments separated by "-"',
    );
  }

  const values = segments.map((segment, i) => {
    if (!/^[0-9A-Fa-f]{1,8}$/.test(segment)) {
      throw new Error(
        `Invalid license format: segment ${i + 1} is not a hexadecimal number of 1 to 8 digits`,
      );
    }
    return Number.parseInt(segment, 16);
  });

  return dataReport(ReportData.DataFirmwareActivationData, (view) => {
    values.forEach((value, i) => {
      view.setUint32(1 + i * 4, value, true);
    });
  });
}
