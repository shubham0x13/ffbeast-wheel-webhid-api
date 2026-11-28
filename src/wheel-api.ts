import { EventEmitter } from "eventemitter3";

import {
  INTERFACE_0_USAGE,
  INTERFACE_0_USAGE_PAGE,
  PID,
  REPORT_SIZE,
  VID,
} from "./constants";
import { SettingField } from "./enums";
import { FIELD_TYPE_MAP, FieldType, ReportData, ReportType } from "./protocol";
import {
  AdcSettings,
  DeviceSettings,
  DeviceState,
  DirectControl,
  EffectSettings,
  FirmwareLicense,
  GpioSettings,
  HardwareSettings,
  type WheelEvents,
} from "./types";
import {
  assertFinite,
  convertPositionToDegrees,
  isTargetDevice,
  normalizeTorque,
  StructReader,
  toClampedInt,
} from "./utils";

/**
 * WebHID-based API for communicating with the wheel controller.
 *
 * @example
 * ```ts
 * import { WheelApi } from "@shubham0x13/ffbeast-wheel-webhid-api";
 *
 * const wheel = new WheelApi();
 *
 * wheel.on("stateReceived", (state) => {
 *   console.log("Position:", state.position);
 * });
 *
 * await wheel.connect();
 *
 * // ... later
 *
 * await wheel.disconnect();
 * await wheel.destroy();
 * ```
 */
export class WheelApi extends EventEmitter<WheelEvents> {
  /**
   * Last received device state.
   * @returns Device state, or `null` if no state received yet.
   */
  public get lastState(): Readonly<DeviceState> | null {
    if (!this._lastState) {
      return null;
    }
    return {
      ...this._lastState,
      firmwareVersion: { ...this._lastState.firmwareVersion },
    };
  }

  /**
   * Current wheel position in degrees.
   * @returns Position in degrees, or `null` if no state has been received or
   * the motion range is unknown.
   */
  public get positionDegrees(): number | null {
    if (!this._lastState || this.cachedMotionRange === null) {
      return null;
    }
    return convertPositionToDegrees(
      this._lastState.position,
      this.cachedMotionRange,
    );
  }

  /**
   * Current torque normalized to [-100, 100] range.
   * @returns Normalized torque, or `null` if no state has been received.
   */
  public get torqueNormalized(): number | null {
    return this._lastState?.torqueNormalized ?? null;
  }

  /**
   * Current firmware release type.
   * @returns Release type number, or `null` if no state has been received.
   */
  public get firmwareReleaseType(): number | null {
    return this._lastState?.firmwareVersion.releaseType ?? null;
  }

  /**
   * Current firmware version string.
   * @returns Version string (e.g., "1.2.3"), or `null` if no state has been
   * received.
   */
  public get firmwareVersion(): string | null {
    if (!this._lastState) {
      return null;
    }
    const v = this._lastState.firmwareVersion;
    return `${v.major}.${v.minor}.${v.patch}`;
  }

  /**
   * Device connection status.
   * @returns `true` if connected and opened.
   */
  public get isConnected(): boolean {
    return this.device?.opened ?? false;
  }

  private device: HIDDevice | null = null;
  private _lastState: DeviceState | null = null;
  private cachedMotionRange: number | null = null;
  private openQueue: Promise<void> = Promise.resolve();

  constructor() {
    super();

    if (!WheelApi.isSupported()) {
      throw new Error("WebHID is not supported in this browser.");
    }

    navigator.hid.addEventListener("connect", this.handleConnect);
    navigator.hid.addEventListener("disconnect", this.handleDisconnect);
  }

  /**
   * Checks if WebHID is supported in the current browser.
   * @returns `true` if supported (Chrome/Edge/Opera).
   */
  public static isSupported(): boolean {
    return "hid" in navigator;
  }

  /**
   * Opens the browser's device picker to connect to a wheel.
   *
   * @remarks
   * Must be called from a user gesture (e.g. a click handler), as required by
   * `navigator.hid.requestDevice()`. If another wheel is already connected it
   * is disconnected first.
   *
   * @returns `true` if a device was connected, `false` if the user closed the
   * picker without selecting one.
   * @throws Error if the selected device could not be opened. The underlying
   * `DOMException` is available as `cause`.
   */
  public async connect(): Promise<boolean> {
    const devices = await navigator.hid.requestDevice({
      filters: [
        {
          vendorId: VID,
          productId: PID,
          usagePage: INTERFACE_0_USAGE_PAGE,
          usage: INTERFACE_0_USAGE,
        },
      ],
    });

    const device = devices[0];
    if (!device) {
      return false;
    }
    await this.openDevice(device);
    return true;
  }

  /**
   * Attempts to reconnect to a previously authorized device.
   * @returns `true` if a device was found and connected, `false` if no
   * previously authorized wheel is available.
   * @throws Error if the device was found but could not be opened. The
   * underlying `DOMException` is available as `cause`.
   */
  public async tryAutoConnect(): Promise<boolean> {
    const devices = await navigator.hid.getDevices();
    const device = devices.find((d) => isTargetDevice(d));
    if (!device) {
      return false;
    }
    await this.openDevice(device);
    return true;
  }

  /**
   * Disconnects from the current device.
   */
  public async disconnect(): Promise<void> {
    if (!this.device) {
      return;
    }

    const deviceToDisconnect = this.device;

    try {
      this.device.removeEventListener("inputreport", this.handleInputReport);
      await this.device.close();
    } catch {
      // Silent fail
    } finally {
      this.device = null;
      this._lastState = null;
      this.cachedMotionRange = null;
      this.emit("deviceDisconnected", deviceToDisconnect);
    }
  }

  /**
   * Cleans up all resources and event listeners.
   * Must be called when the API instance is no longer needed.
   */
  public async destroy(): Promise<void> {
    await this.disconnect();
    navigator.hid.removeEventListener("connect", this.handleConnect);
    navigator.hid.removeEventListener("disconnect", this.handleDisconnect);
    this.removeAllListeners();
  }

  /**
   * Reads the current effect settings from the device.
   * @returns Effect settings object.
   */
  public async readEffectSettings(): Promise<EffectSettings> {
    const r = new StructReader(
      await this.getFeatureReport(ReportType.EffectSettingsFeature),
    );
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

  /**
   * Reads the current hardware settings from the device.
   * @returns Hardware settings object.
   */
  public async readHardwareSettings(): Promise<HardwareSettings> {
    const r = new StructReader(
      await this.getFeatureReport(ReportType.HardwareSettingsFeature),
    );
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

  /**
   * Reads the current GPIO extension settings from the device.
   * @returns GPIO settings object.
   */
  public async readGpioExtensionSettings(): Promise<GpioSettings> {
    const r = new StructReader(
      await this.getFeatureReport(ReportType.GpioSettingsFeature),
    );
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

  /**
   * Reads the current ADC extension settings from the device.
   * @returns ADC settings object.
   */
  public async readAdcExtensionSettings(): Promise<AdcSettings> {
    const r = new StructReader(
      await this.getFeatureReport(ReportType.AdcSettingsFeature),
    );

    return {
      rAxisMin: r.array(3, () => r.u16()),
      rAxisMax: r.array(3, () => r.u16()),
      rAxisSmoothing: r.array(3, () => r.u8()),
      rAxisToButtonLow: r.array(3, () => r.u8()),
      rAxisToButtonHigh: r.array(3, () => r.u8()),
      rAxisInvert: r.array(3, () => r.u8()),
    };
  }

  /**
   * Reads the firmware license information from the device.
   * @returns Firmware license object.
   */
  public async readFirmwareLicense(): Promise<FirmwareLicense> {
    const r = new StructReader(
      await this.getFeatureReport(ReportType.FirmwareLicenseFeature),
    );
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

  /**
   * Reads all settings from the device sequentially.
   * @returns Object containing all settings groups.
   */
  public async readAllSettings(): Promise<DeviceSettings> {
    const effects = await this.readEffectSettings();
    const hardware = await this.readHardwareSettings();
    const gpio = await this.readGpioExtensionSettings();
    const adc = await this.readAdcExtensionSettings();

    return {
      effects,
      hardware,
      gpio,
      adc,
    };
  }

  /**
   * Writes a single setting value to the device.
   *
   * @remarks
   * Integer fields are rounded to the nearest integer and clamped to the
   * range of the field's wire type. Float fields are written as 32-bit
   * floats.
   *
   * @param field - The setting field to write.
   * @param index - Sub-index for array-based settings (`0` for scalar settings).
   * @param value - The value to write.
   * @throws Error if the device is not connected.
   * @throws RangeError if `index` is not an integer in `[0, 255]` or `value`
   * is not a finite number.
   */
  public async sendSetting(
    field: SettingField,
    index: number,
    value: number,
  ): Promise<void> {
    if (!this.device?.opened) {
      throw new Error("Device is not connected");
    }

    if (!Number.isInteger(index) || index < 0 || index > 0xff) {
      throw new RangeError(
        `index must be an integer in [0, 255], received ${String(index)}`,
      );
    }

    const type = FIELD_TYPE_MAP[field];
    const buffer = new ArrayBuffer(REPORT_SIZE);
    const view = new DataView(buffer);

    // Header
    view.setUint8(0, ReportData.DataSettingsFieldData);
    view.setUint8(1, field);
    view.setUint8(2, index);

    // Value Wrapper starts at offset 3
    const VAL_OFFSET = 3;
    let encoded: number;

    switch (type) {
      case FieldType.Int8:
        encoded = toClampedInt(value, -0x80, 0x7f, "value");
        view.setInt8(VAL_OFFSET, encoded);
        break;
      case FieldType.Uint8:
        encoded = toClampedInt(value, 0, 0xff, "value");
        view.setUint8(VAL_OFFSET, encoded);
        break;
      case FieldType.Int16:
        encoded = toClampedInt(value, -0x8000, 0x7fff, "value");
        view.setInt16(VAL_OFFSET, encoded, true);
        break;
      case FieldType.Uint16:
        encoded = toClampedInt(value, 0, 0xffff, "value");
        view.setUint16(VAL_OFFSET, encoded, true);
        break;
      case FieldType.Int32:
        encoded = toClampedInt(value, -0x8000_0000, 0x7fff_ffff, "value");
        view.setInt32(VAL_OFFSET, encoded, true);
        break;
      case FieldType.Uint32:
        encoded = toClampedInt(value, 0, 0xffff_ffff, "value");
        view.setUint32(VAL_OFFSET, encoded, true);
        break;
      case FieldType.Float32:
        assertFinite(value, "value");
        view.setFloat32(VAL_OFFSET, value, true);
        // Cache what the device will actually store (float32 precision).
        encoded = view.getFloat32(VAL_OFFSET, true);
        break;
      default: {
        // Compile-time exhaustiveness check: adding a FieldType without
        // handling it here is a type error.
        const unsupported: never = type;
        throw new Error(`Unsupported field type: ${String(unsupported)}`);
      }
    }

    await this.device.sendReport(
      ReportType.GenericInputOutput,
      new Uint8Array(buffer),
    );

    // Update cached values if necessary
    if (field === SettingField.MotionRange) {
      this.cachedMotionRange = encoded;
    }
  }

  /**
   * Sends direct force feedback control to the device.
   *
   * @remarks
   * Values are rounded to the nearest integer and clamped to their documented
   * ranges.
   *
   * The device falls back to its default mode when it stops receiving direct
   * control reports for an extended period (per the reference C++ header), so
   * send this repeatedly while direct control is in use.
   *
   * @param control - Force feedback control values.
   * @throws Error if the device is not connected.
   * @throws RangeError if any value is not a finite number.
   */
  public async sendDirectControl(control: DirectControl): Promise<void> {
    if (!this.device?.opened) {
      throw new Error("Device is not connected");
    }

    const buffer = new ArrayBuffer(REPORT_SIZE);
    const view = new DataView(buffer);

    view.setUint8(0, ReportData.DataOverrideData);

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

    await this.device.sendReport(
      ReportType.GenericInputOutput,
      new Uint8Array(buffer),
    );
  }

  /**
   * Sends the firmware activation license key to the device.
   *
   * @remarks
   * The payload is the three 32-bit key segments, little-endian, directly
   * after the command byte. The FFBeast protocol page defines the activation
   * payload as `{ uint8_t DeviceType; uint32_t SerialKey[3]; }`, but
   * `DeviceTypeEnum` is not publicly documented and the reference C++ API
   * does not implement activation, so this layout is unverified against that
   * definition. Verify on hardware before relying on it.
   *
   * @param license - The license key, formatted as
   * `"XXXXXXXX-XXXXXXXX-XXXXXXXX"` (three 8-digit hex segments).
   * @returns `true` once the key has been sent, or immediately if the device
   * already reports itself as registered.
   * @throws Error if the device is not connected or the key is malformed.
   */
  public async sendFirmwareActivation(license: string): Promise<boolean> {
    if (!this.device?.opened) {
      throw new Error("Device is not connected");
    }

    if (this._lastState?.isRegistered === 1) {
      return true;
    }

    const chunks = license.trim().split("-");

    if (chunks.length !== 3) {
      throw new Error("Invalid license format: Incorrect number of segments.");
    }

    const buffer = new ArrayBuffer(REPORT_SIZE);
    const view = new DataView(buffer);

    view.setUint8(0, ReportData.DataFirmwareActivationData);

    for (let i = 0; i < 3; i++) {
      const chunk = chunks[i]!;

      // Each segment must be exactly 8 hex characters
      if (!/^[0-9A-Fa-f]{8}$/.test(chunk)) {
        throw new Error(
          `Invalid license format: Segment ${
            i + 1
          } is not a valid 8-character hex string.`,
        );
      }

      const value = parseInt(chunk, 16);

      // Write 32-bit integer (Little Endian)
      // Offset starts at 1 (after command byte), then increments by 4 bytes per chunk
      // Chunk 0: byte 1, Chunk 1: byte 5, Chunk 2: byte 9
      view.setUint32(1 + i * 4, value, true);
    }

    await this.device.sendReport(
      ReportType.GenericInputOutput,
      new Uint8Array(buffer),
    );
    return true;
  }

  /**
   * Saves current settings to flash and reboots the controller.
   */
  public async saveAndReboot(): Promise<void> {
    await this.sendGenericCommand(ReportData.CommandSaveSettings);
  }

  /**
   * Reboots the controller without saving settings.
   */
  public async rebootController(): Promise<void> {
    await this.sendGenericCommand(ReportData.CommandReboot);
  }

  /**
   * Switches the device to DFU mode for firmware updates.
   */
  public async switchToDfu(): Promise<void> {
    await this.sendGenericCommand(ReportData.CommandDfuMode);
  }

  /**
   * Sets the current wheel position as center.
   */
  public async resetWheelCenter(): Promise<void> {
    await this.sendGenericCommand(ReportData.CommandResetCenter);
  }

  // ------------------------------------------------------------------------
  // Event Handlers
  // ------------------------------------------------------------------------

  private handleConnect = (event: HIDConnectionEvent) => {
    if (this.device?.opened) {
      return;
    }

    if (isTargetDevice(event.device)) {
      void this.openDevice(event.device).catch((error: unknown) => {
        this.emit(
          "error",
          new Error("Failed to auto-connect to device", {
            cause: error,
          }),
        );
      });
    }
  };

  private handleDisconnect = (event: HIDConnectionEvent) => {
    if (event.device === this.device) {
      void this.disconnect();
    }
  };

  private handleInputReport = (event: HIDInputReportEvent) => {
    try {
      const reportId = event.reportId as ReportType;
      if (reportId !== ReportType.GenericInputOutput) {
        return;
      }

      const r = new StructReader(event.data);
      const newState: DeviceState = {
        firmwareVersion: {
          releaseType: r.u8(),
          major: r.u8(),
          minor: r.u8(),
          patch: r.u8(),
        },
        isRegistered: r.u8(),
        position: r.i16(),
        torque: r.i16(),
        positionDegrees: null,
        torqueNormalized: 0,
      };

      newState.positionDegrees =
        this.cachedMotionRange !== null
          ? convertPositionToDegrees(newState.position, this.cachedMotionRange)
          : null;

      newState.torqueNormalized = normalizeTorque(newState.torque);
      this._lastState = newState;
      this.emit("stateReceived", newState);
    } catch (error) {
      this.emit(
        "error",
        new Error("Failed to process input report", { cause: error }),
      );
    }
  };

  // ------------------------------------------------------------------------
  // Private Helpers
  // ------------------------------------------------------------------------

  /**
   * Opens `device`, serialized so that overlapping calls (for example
   * {@link WheelApi.tryAutoConnect} racing a `connect` event on page load)
   * cannot interleave.
   */
  private openDevice(device: HIDDevice): Promise<void> {
    const task = this.openQueue.then(() => this.openDeviceNow(device));
    // Keep the queue alive after a failure; the caller still sees the error.
    this.openQueue = task.catch(() => undefined);
    return task;
  }

  private async openDeviceNow(device: HIDDevice): Promise<void> {
    if (this.device === device && device.opened) {
      return;
    }

    // Release the previous device so its input reports do not keep arriving.
    if (this.device) {
      await this.disconnect();
    }

    if (!device.opened) {
      try {
        await device.open();
      } catch (error) {
        throw new Error("Failed to open device", { cause: error });
      }
    }

    this.device = device;
    this._lastState = null;
    this.cachedMotionRange = null;

    // Cache motion range from effect settings. Not fatal: positionDegrees
    // stays null until the motion range is known.
    try {
      const settings = await this.readEffectSettings();
      this.cachedMotionRange = settings.motionRange;
    } catch {
      this.cachedMotionRange = null;
    }

    device.addEventListener("inputreport", this.handleInputReport);
    this.emit("deviceConnected", device);
  }

  private async sendGenericCommand(reportData: ReportData): Promise<void> {
    if (!this.device?.opened) {
      throw new Error("Device is not connected");
    }

    const data = new Uint8Array(REPORT_SIZE);
    data[0] = reportData;
    await this.device.sendReport(ReportType.GenericInputOutput, data);
  }

  private async getFeatureReport(reportId: number): Promise<DataView> {
    if (!this.device?.opened) {
      throw new Error("Device is not connected");
    }

    const view = await this.device.receiveFeatureReport(reportId);

    // The WebHID spec allows the returned data to start with the report ID
    // byte. Every FFBeast feature payload is exactly REPORT_SIZE bytes, so the
    // length tells the two layouts apart. Checking the first byte alone would
    // be ambiguous: a motion range of 802 (0x0322) also starts with 0x22.
    const offset = view.byteLength > REPORT_SIZE ? 1 : 0;
    const length = view.byteLength - offset;

    if (length < REPORT_SIZE) {
      throw new Error(
        `Feature report 0x${reportId.toString(16)} is too short: expected ${REPORT_SIZE} bytes, received ${length}`,
      );
    }

    return new DataView(view.buffer, view.byteOffset + offset, length);
  }
}
