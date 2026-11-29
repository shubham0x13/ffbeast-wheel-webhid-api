/** GPIO extension mode (`ExtensionModeEnum` in the reference header). */
export enum ExtensionMode {
  None = 0,
  Custom = 1,
}

/** Function assigned to a GPIO extension pin (`PinModeEnum`). */
export enum PinMode {
  None = 0,
  Gpio = 1,
  Analog = 2,
  SpiCs = 3,
  SpiSck = 4,
  SpiMiso = 5,
  EnableEffects = 6,
  CenterReset = 7,
  BrakingPwm = 8,
  EffectLed = 9,
  Reboot = 10,
}

/** How a button input is interpreted (`ButtonModeEnum`). */
export enum ButtonMode {
  None = 0,
  Normal = 1,
  Inverted = 2,
  /** Not implemented by the firmware, according to the reference header. */
  Pulse = 3,
  /** Not implemented by the firmware, according to the reference header. */
  PulseInverted = 4,
}

/** Amplifier gain setting (`AmplifierGainEnum`). */
export enum AmplifierGain {
  Gain80 = 0,
  Gain40 = 1,
  Gain20 = 2,
  Gain10 = 3,
}

/** SPI mode used to read the GPIO extension (`SpiModeEnum`). */
export enum SpiMode {
  /**
   * The first bit is output as soon as CS activates. Sequence: read, clock up,
   * delay, clock down, delay.
   */
  Mode0 = 0,
  /**
   * The first bit is output on the first clock edge after CS activates.
   * Sequence: clock up, delay, read, clock down, delay.
   */
  Mode1 = 1,
  /**
   * The first bit is output as soon as CS activates. Sequence: read, clock
   * down, delay, clock up, delay.
   */
  Mode2 = 2,
  /**
   * The first bit is output on the first clock edge after CS activates.
   * Sequence: clock down, delay, read, clock up, delay.
   */
  Mode3 = 3,
}

/**
 * Edge of the chip-select signal that triggers the SPI latch
 * (`SpiLatchModeEnum`).
 */
export enum SpiLatchMode {
  /** nCS goes up to trigger the SPI latch. */
  LatchUp = 0,
  /** nCS goes down to trigger the SPI latch. */
  LatchDown = 1,
}

/**
 * Identifiers of the settings written with {@link WheelApi.sendSetting}
 * (`SettingsFieldEnum`).
 */
export enum SettingField {
  DirectXConstantDirection = 0,
  DirectXSpringStrength = 1,
  DirectXConstantStrength = 2,
  DirectXPeriodicStrength = 3,

  TotalEffectStrength = 4,
  MotionRange = 5,
  SoftStopStrength = 6,
  SoftStopRange = 7,
  StaticDampeningStrength = 8,
  SoftStopDampeningStrength = 9,
  /** Supported by firmware RC.26.1.1; ignored by RC.24.1.4. */
  DynamicDampeningStrength = 10,

  /** Applies after {@link WheelApi.saveAndReboot}. */
  ForceEnabled = 11,
  DebugTorque = 12,
  /** Applies after {@link WheelApi.saveAndReboot}. */
  AmplifierGain = 13,

  CalibrationMagnitude = 15,
  CalibrationSpeed = 16,

  PowerLimit = 17,
  BrakingLimit = 18,
  PositionSmoothing = 19,
  SpeedBufferSize = 20,

  EncoderDirection = 21,
  ForceDirection = 22,
  PolePairs = 23,
  EncoderCPR = 24,

  PGain = 25,
  IGain = 26,

  ExtensionMode = 27,
  /** Applies after {@link WheelApi.saveAndReboot}. */
  PinMode = 28,
  ButtonMode = 29,

  SpiMode = 30,
  SpiLatchMode = 31,
  SpiLatchDelay = 32,
  SpiClkPulseLength = 33,

  AdcMinDeadZone = 34,
  AdcMaxDeadZone = 35,
  AdcToButtonLow = 36,
  AdcToButtonHigh = 37,
  AdcSmoothing = 38,
  AdcInvert = 39,

  /**
   * Sets pin Z0 (`pinMode[8]`) to {@link PinMode.CenterReset} for a non-zero
   * value, or {@link PinMode.None} for zero. The index is ignored. Applies
   * after {@link WheelApi.saveAndReboot}.
   */
  ResetCenterOnZ0 = 41,
  IntegratedSpringStrength = 43,
}
