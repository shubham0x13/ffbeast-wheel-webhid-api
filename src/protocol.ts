/**
 * Wire-protocol identifiers used internally by {@link WheelApi}.
 *
 * Nothing in this module is part of the public API; it is not re-exported
 * from the package entry point. Values follow the reference C++ `wheel_api.h`.
 *
 * @internal
 * @module
 */
import { SettingField } from "./enums";

/** Command/data identifiers carried in the first payload byte of a generic report. */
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
 * HID report IDs on the vendor interface (interface 0).
 *
 * @remarks
 * The reference header also lists HID PID force-feedback report IDs, which
 * belong to the standard joystick interface (interface 1). This library only
 * talks to interface 0, and several of those IDs share values, which breaks
 * TypeScript's enum reverse mapping, so they are omitted.
 */
export enum ReportType {
  HardwareSettingsFeature = 0x21,
  EffectSettingsFeature = 0x22,
  FirmwareLicenseFeature = 0x25,
  GpioSettingsFeature = 0xa1,
  AdcSettingsFeature = 0xa2,
  GenericInputOutput = 0xa3,
}

/**
 * Binary field type identifiers for parsing HID reports.
 */
export enum FieldType {
  Int8,
  Uint8,
  Int16,
  Uint16,
  Int32,
  Uint32,
  Float32,
}

/**
 * Maps {@link SettingField} values to their corresponding {@link FieldType}.
 *
 * @remarks
 * This mapping is based on the struct definitions in the original C++
 * `wheel_api.h`, plus `DynamicDampeningStrength` from the protocol page at
 * https://ffbeast.github.io/docs/en/wheel_programming.html.
 *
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

  [SettingField.ResetCenterOnZ0]: FieldType.Uint8,
};
