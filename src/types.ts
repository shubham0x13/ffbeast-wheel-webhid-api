import type {
  AmplifierGain,
  ButtonMode,
  ExtensionMode,
  PinMode,
  SpiLatchMode,
  SpiMode,
} from "./enums";

export interface FirmwareVersion {
  releaseType: number;
  /** Year of the release. */
  major: number;
  /** Minor version (incremented when companion app update is needed). */
  minor: number;
  /** Patch version (incremented on each patch within the same version). */
  patch: number;
}

export interface FirmwareLicense {
  firmwareVersion: FirmwareVersion;
  /** Serial key components (3 x 32-bit values). */
  serialKey: number[];
  /** Device ID components (3 x 32-bit values). */
  deviceId: number[];
  /** Registration status (0 = unregistered, 1 = registered). */
  isRegistered: number;
}

export interface EffectSettings {
  /** Motion range in degrees. */
  motionRange: number;
  /** Static dampening strength (0 to 100%). */
  staticDampeningStrength: number;
  /** Soft stop dampening strength (0 to 100%). */
  softStopDampeningStrength: number;
  /** Total effect strength (0 to 100%). */
  totalEffectStrength: number;
  /** Integrated spring strength (0 to 100%). */
  integratedSpringStrength: number;
  /** Soft stop range in degrees (added on top of MotionRange). */
  softStopRange: number;
  /** Soft stop strength (0 to 100%). */
  softStopStrength: number;
  /** DirectX constant force direction (-1 or +1). */
  directXConstantDirection: number;
  /** DirectX spring strength (0 to 100%). */
  directXSpringStrength: number;
  /** DirectX constant strength (0 to 100%). */
  directXConstantStrength: number;
  /** DirectX periodic strength (0 to 100%). */
  directXPeriodicStrength: number;
  /**
   * Dynamic dampening strength (0 to 100%).
   * @remarks Not meaningful on firmware without dynamic dampening; see
   * {@link SettingField.DynamicDampeningStrength}.
   */
  dynamicDampeningStrength: number;
}

/**
 * @remarks `amplifierGain` is the raw byte reported by the device. Firmware
 * newer than this library may report a value that {@link AmplifierGain} does
 * not list.
 */
export interface HardwareSettings {
  /** Encoder counts per revolution (CPR). */
  encoderCPR: number;
  /** Integral gain (I-Gain) for PID. */
  integralGain: number;
  /** Proportional gain (P-Gain) for PID. */
  proportionalGain: number;
  /** Force feedback enabled (0 = Disabled, 1 = Enabled). */
  forceEnabled: number;
  /** Debug torque output enabled (0 = Disabled, 1 = Enabled). */
  debugTorque: number;
  /** Amplifier gain setting. */
  amplifierGain: AmplifierGain;
  /** Calibration magnitude (0 to 100%). */
  calibrationMagnitude: number;
  /** Calibration speed (0 to 100%). */
  calibrationSpeed: number;
  /** Power limit (0 to 100%). */
  powerLimit: number;
  /** Braking limit (0 to 100%). */
  brakingLimit: number;
  /** Position smoothing (0 to 100%). */
  positionSmoothing: number;
  /** Speed buffer size. */
  speedBufferSize: number;
  /** Encoder direction multiplier (-1 or +1). */
  encoderDirection: number;
  /** Force direction multiplier (-1 or +1). */
  forceDirection: number;
  /** Number of motor pole pairs. */
  polePairs: number;
}

export interface AdcSettings {
  /** Minimum raw values for the 3 analog axes. */
  rAxisMin: number[];
  /** Maximum raw values for the 3 analog axes. */
  rAxisMax: number[];
  /** Axis smoothing factor. Divide by 100 to get a ratio from 0 to 1. */
  rAxisSmoothing: number[];
  /** Point in % where the low button triggers; 0 disables it. */
  rAxisToButtonLow: number[];
  /** Point in % where the high button triggers; 100 disables it. */
  rAxisToButtonHigh: number[];
  /** Axis inversion flags (0 or 1). */
  rAxisInvert: number[];
}

/**
 * @remarks Enum-typed fields hold the raw bytes reported by the device.
 * Firmware newer than this library may report values the enums do not list.
 */
export interface GpioSettings {
  /** Extension mode. */
  extensionMode: ExtensionMode;
  /** Pin mode configuration for 10 pins. */
  pinMode: PinMode[];
  /** Button mode configuration for 32 buttons. */
  buttonMode: ButtonMode[];
  /** SPI communication mode. */
  spiMode: SpiMode;
  /** SPI latch mode. */
  spiLatchMode: SpiLatchMode;
  /** SPI latch delay in microseconds. */
  spiLatchDelay: number;
  /** SPI clock pulse length in microseconds. */
  spiClkPulseLength: number;
}

/**
 * Direct control forces applied to the wheel.
 * @remarks All force values are normalized range (-10000 to +10000).
 */
export interface DirectControl {
  /**
   * Spring force acting opposite to wheel rotation.
   * - Range: -10000 to +10000
   * - Default: 0
   */
  springForce: number;

  /**
   * Constant force moving the wheel in a specific direction.
   * - Range: -10000 to +10000
   * - Default: 0
   */
  constantForce: number;

  /**
   * Periodic effect force (sine/triangle/etc). Not affected by dampening.
   * - Range: -10000 to +10000
   * - Default: 0
   */
  periodicForce: number;

  /**
   * Inverse scale for DirectX forces, excluding periodic and dampening:
   * `TotalForce = InitialForce * (1 - forceDrop / 100)`. Direct control forces
   * are not affected.
   * - Range: 0 to 100
   * - Default: 0
   */
  forceDrop: number;
}

/**
 * Real-time device state received from the wheel controller.
 */
export interface DeviceState {
  firmwareVersion: FirmwareVersion;
  /** Registration status (0 = unregistered, 1 = registered). */
  isRegistered: number;

  /** Raw wheel position, from -10000 to +10000. */
  position: number;

  /** Raw torque currently being output, from -10000 to +10000. */
  torque: number;

  /**
   * Wheel position converted to degrees based on the active motion range.
   * @remarks Computed property. Null if motion range is not yet cached.
   */
  positionDegrees: number | null;

  /**
   * Current torque normalized to a percentage range (-100 to 100).
   * @remarks Computed property.
   */
  torqueNormalized: number;
}

/**
 * Aggregated settings object containing all configuration groups.
 * @remarks Returned by {@link WheelApi.readAllSettings}; not part of the
 * reference C++ API.
 */
export interface DeviceSettings {
  effects: EffectSettings;
  hardware: HardwareSettings;
  gpio: GpioSettings;
  adc: AdcSettings;
}

/** Options for {@link WheelApi}. */
export interface WheelApiOptions {
  /**
   * Connect automatically when a previously authorized wheel is plugged in.
   * @defaultValue true
   */
  autoConnect?: boolean;
}

/** Event handler signatures for {@link WheelApi} events. */
export interface WheelEvents {
  /** Emitted when a device is successfully connected. */
  deviceConnected: (device: HIDDevice) => void;

  /** Emitted when the device is disconnected. */
  deviceDisconnected: (device: HIDDevice) => void;

  /** Emitted when new device state is received. */
  stateReceived: (state: DeviceState) => void;

  /**
   * Emitted when an error occurs during background processing, such as
   * parsing input reports or connecting automatically.
   * @remarks Direct API calls (like `sendSetting`) reject their promise
   * instead.
   */
  error: (error: Error) => void;
}
