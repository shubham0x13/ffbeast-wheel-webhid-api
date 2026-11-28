import { EventEmitter } from "eventemitter3";

import { SettingField } from "./enums";
import {
  encodeCommand,
  encodeDirectControl,
  encodeFirmwareActivation,
  encodeSetting,
  featureReportPayload,
  isWheelDevice,
  parseAdcSettings,
  parseDeviceState,
  parseEffectSettings,
  parseFirmwareLicense,
  parseGpioSettings,
  parseHardwareSettings,
  ReportData,
  ReportType,
  WHEEL_DEVICE_FILTER,
} from "./internal/protocol";
import type {
  AdcSettings,
  DeviceSettings,
  DeviceState,
  DirectControl,
  EffectSettings,
  FirmwareLicense,
  GpioSettings,
  HardwareSettings,
  WheelEvents,
} from "./types";
import { convertPositionToDegrees, normalizeTorque } from "./conversions";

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
  #device: HIDDevice | null = null;
  #lastState: DeviceState | null = null;
  #cachedMotionRange: number | null = null;
  #openQueue: Promise<void> = Promise.resolve();

  constructor() {
    super();

    if (!WheelApi.isSupported()) {
      throw new Error("WebHID is not supported in this browser.");
    }

    navigator.hid.addEventListener("connect", this.#handleConnect);
    navigator.hid.addEventListener("disconnect", this.#handleDisconnect);
  }

  /**
   * Last received device state.
   * @returns Device state, or `null` if no state received yet.
   */
  public get lastState(): Readonly<DeviceState> | null {
    if (!this.#lastState) {
      return null;
    }
    return {
      ...this.#lastState,
      firmwareVersion: { ...this.#lastState.firmwareVersion },
    };
  }

  /**
   * Current wheel position in degrees.
   * @returns Position in degrees, or `null` if no state has been received or
   * the motion range is unknown.
   */
  public get positionDegrees(): number | null {
    if (!this.#lastState || this.#cachedMotionRange === null) {
      return null;
    }
    return convertPositionToDegrees(
      this.#lastState.position,
      this.#cachedMotionRange,
    );
  }

  /**
   * Current torque normalized to [-100, 100] range.
   * @returns Normalized torque, or `null` if no state has been received.
   */
  public get torqueNormalized(): number | null {
    return this.#lastState?.torqueNormalized ?? null;
  }

  /**
   * Current firmware release type.
   * @returns Release type number, or `null` if no state has been received.
   */
  public get firmwareReleaseType(): number | null {
    return this.#lastState?.firmwareVersion.releaseType ?? null;
  }

  /**
   * Current firmware version string.
   * @returns Version string (e.g., "1.2.3"), or `null` if no state has been
   * received.
   */
  public get firmwareVersion(): string | null {
    if (!this.#lastState) {
      return null;
    }
    const v = this.#lastState.firmwareVersion;
    return `${v.major}.${v.minor}.${v.patch}`;
  }

  /**
   * Device connection status.
   * @returns `true` if connected and opened.
   */
  public get isConnected(): boolean {
    return this.#device?.opened ?? false;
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
      filters: [WHEEL_DEVICE_FILTER],
    });

    const device = devices[0];
    if (!device) {
      return false;
    }
    await this.#openDevice(device);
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
    const device = devices.find((d) => isWheelDevice(d));
    if (!device) {
      return false;
    }
    await this.#openDevice(device);
    return true;
  }

  /**
   * Disconnects from the current device.
   */
  public async disconnect(): Promise<void> {
    if (!this.#device) {
      return;
    }

    const deviceToDisconnect = this.#device;

    try {
      this.#device.removeEventListener("inputreport", this.#handleInputReport);
      await this.#device.close();
    } catch {
      // Silent fail
    } finally {
      this.#device = null;
      this.#lastState = null;
      this.#cachedMotionRange = null;
      this.emit("deviceDisconnected", deviceToDisconnect);
    }
  }

  /**
   * Cleans up all resources and event listeners.
   * Must be called when the API instance is no longer needed.
   */
  public async destroy(): Promise<void> {
    await this.disconnect();
    navigator.hid.removeEventListener("connect", this.#handleConnect);
    navigator.hid.removeEventListener("disconnect", this.#handleDisconnect);
    this.removeAllListeners();
  }

  /**
   * Reads the current effect settings from the device.
   * @returns Effect settings object.
   */
  public async readEffectSettings(): Promise<EffectSettings> {
    return parseEffectSettings(
      await this.#getFeatureReport(ReportType.EffectSettingsFeature),
    );
  }

  /**
   * Reads the current hardware settings from the device.
   * @returns Hardware settings object.
   */
  public async readHardwareSettings(): Promise<HardwareSettings> {
    return parseHardwareSettings(
      await this.#getFeatureReport(ReportType.HardwareSettingsFeature),
    );
  }

  /**
   * Reads the current GPIO extension settings from the device.
   * @returns GPIO settings object.
   */
  public async readGpioExtensionSettings(): Promise<GpioSettings> {
    return parseGpioSettings(
      await this.#getFeatureReport(ReportType.GpioSettingsFeature),
    );
  }

  /**
   * Reads the current ADC extension settings from the device.
   * @returns ADC settings object.
   */
  public async readAdcExtensionSettings(): Promise<AdcSettings> {
    return parseAdcSettings(
      await this.#getFeatureReport(ReportType.AdcSettingsFeature),
    );
  }

  /**
   * Reads the firmware license information from the device.
   * @returns Firmware license object.
   */
  public async readFirmwareLicense(): Promise<FirmwareLicense> {
    return parseFirmwareLicense(
      await this.#getFeatureReport(ReportType.FirmwareLicenseFeature),
    );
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
    const device = this.#requireDevice();
    const { data, storedValue } = encodeSetting(field, index, value);
    await this.#sendData(device, data);

    if (field === SettingField.MotionRange) {
      this.#cachedMotionRange = storedValue;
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
    const device = this.#requireDevice();
    await this.#sendData(device, encodeDirectControl(control));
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
    const device = this.#requireDevice();

    if (this.#lastState?.isRegistered === 1) {
      return true;
    }

    await this.#sendData(device, encodeFirmwareActivation(license));
    return true;
  }

  /**
   * Saves current settings to flash and reboots the controller.
   */
  public async saveAndReboot(): Promise<void> {
    await this.#sendGenericCommand(ReportData.CommandSaveSettings);
  }

  /**
   * Reboots the controller without saving settings.
   */
  public async rebootController(): Promise<void> {
    await this.#sendGenericCommand(ReportData.CommandReboot);
  }

  /**
   * Switches the device to DFU mode for firmware updates.
   */
  public async switchToDfu(): Promise<void> {
    await this.#sendGenericCommand(ReportData.CommandDfuMode);
  }

  /**
   * Sets the current wheel position as center.
   */
  public async resetWheelCenter(): Promise<void> {
    await this.#sendGenericCommand(ReportData.CommandResetCenter);
  }

  // ------------------------------------------------------------------------
  // Event Handlers
  // ------------------------------------------------------------------------

  #handleConnect = (event: HIDConnectionEvent) => {
    if (this.#device?.opened) {
      return;
    }

    if (isWheelDevice(event.device)) {
      void this.#openDevice(event.device).catch((error: unknown) => {
        this.emit(
          "error",
          new Error("Failed to auto-connect to device", {
            cause: error,
          }),
        );
      });
    }
  };

  #handleDisconnect = (event: HIDConnectionEvent) => {
    if (event.device === this.#device) {
      void this.disconnect();
    }
  };

  #handleInputReport = (event: HIDInputReportEvent) => {
    try {
      const reportId = event.reportId as ReportType;
      if (reportId !== ReportType.GenericInputOutput) {
        return;
      }

      const raw = parseDeviceState(event.data);
      const newState: DeviceState = {
        ...raw,
        positionDegrees:
          this.#cachedMotionRange === null
            ? null
            : convertPositionToDegrees(raw.position, this.#cachedMotionRange),
        torqueNormalized: normalizeTorque(raw.torque),
      };
      this.#lastState = newState;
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
  #openDevice(device: HIDDevice): Promise<void> {
    const task = this.#openQueue.then(() => this.#openDeviceNow(device));
    // Keep the queue alive after a failure; the caller still sees the error.
    this.#openQueue = task.catch(() => undefined);
    return task;
  }

  async #openDeviceNow(device: HIDDevice): Promise<void> {
    if (this.#device === device && device.opened) {
      return;
    }

    // Release the previous device so its input reports do not keep arriving.
    if (this.#device) {
      await this.disconnect();
    }

    if (!device.opened) {
      try {
        await device.open();
      } catch (error) {
        throw new Error("Failed to open device", { cause: error });
      }
    }

    this.#device = device;
    this.#lastState = null;
    this.#cachedMotionRange = null;

    // Cache motion range from effect settings. Not fatal: positionDegrees
    // stays null until the motion range is known.
    try {
      const settings = await this.readEffectSettings();
      this.#cachedMotionRange = settings.motionRange;
    } catch {
      this.#cachedMotionRange = null;
    }

    device.addEventListener("inputreport", this.#handleInputReport);
    this.emit("deviceConnected", device);
  }

  /** Returns the open device, or throws if no device is connected. */
  #requireDevice(): HIDDevice {
    if (!this.#device?.opened) {
      throw new Error("Device is not connected");
    }
    return this.#device;
  }

  async #sendGenericCommand(command: ReportData): Promise<void> {
    await this.#sendData(this.#requireDevice(), encodeCommand(command));
  }

  /** Sends a payload on the vendor interface's generic report. */
  async #sendData(
    device: HIDDevice,
    data: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    await device.sendReport(ReportType.GenericInputOutput, data);
  }

  async #getFeatureReport(reportId: ReportType): Promise<DataView> {
    const device = this.#requireDevice();
    const view = await device.receiveFeatureReport(reportId);
    return featureReportPayload(view, reportId);
  }
}
