import { EventEmitter } from "eventemitter3";

import { convertPositionToDegrees, normalizeTorque } from "./conversions";
import { SettingField } from "./enums";
import {
  encodeCommand,
  encodeDirectControl,
  encodeFirmwareActivation,
  encodeSetting,
  featureReportPayload,
  isGenericReport,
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
  WheelApiOptions,
  WheelEvents,
} from "./types";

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
 *   console.log("Position:", state.positionDegrees);
 * });
 *
 * // The device picker must be opened from a user action.
 * connectButton.addEventListener("click", () => {
 *   wheel.connect().catch(console.error);
 * });
 *
 * // Later, for example when the page or component unmounts.
 * // destroy() also disconnects.
 * await wheel.destroy();
 * ```
 */
export class WheelApi extends EventEmitter<WheelEvents> {
  #device: HIDDevice | null = null;
  #lastState: DeviceState | null = null;
  #cachedMotionRange: number | null = null;
  #queue: Promise<void> = Promise.resolve();
  #pendingConnections = 0;
  #unplugged = new WeakSet<HIDDevice>();
  #destroyed = false;
  readonly #autoConnect: boolean;

  /** @param options - See {@link WheelApiOptions}. */
  constructor(options: WheelApiOptions = {}) {
    super();

    if (!WheelApi.isSupported()) {
      throw new Error(
        "WebHID is not available. It requires a supported browser and a secure context (HTTPS or localhost)",
      );
    }

    this.#autoConnect = options.autoConnect ?? true;
    if (this.#autoConnect) {
      navigator.hid.addEventListener("connect", this.#handleConnect);
    }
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
   * Whether a previously authorized wheel connects automatically when plugged
   * in. Set with {@link WheelApiOptions.autoConnect}.
   */
  public get autoConnect(): boolean {
    return this.#autoConnect;
  }

  /**
   * Checks whether the current environment supports WebHID.
   * @returns `false` outside browsers (for example during server-side
   * rendering) and in browsers without WebHID.
   */
  public static isSupported(): boolean {
    return typeof navigator !== "undefined" && "hid" in navigator;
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
   * Disconnects from the current device. A connection in progress finishes
   * first.
   */
  public async disconnect(): Promise<void> {
    await this.#enqueue(() => this.#disconnectNow());
  }

  /**
   * Cleans up all resources and event listeners.
   * Must be called when the API instance is no longer needed.
   *
   * @remarks
   * A {@link WheelApi.connect} or {@link WheelApi.tryAutoConnect} call that is
   * still pending rejects instead of connecting; `destroy()` resolves once it
   * has finished.
   */
  public async destroy(): Promise<void> {
    this.#destroyed = true;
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
   * Values are rounded to the nearest integer and clamped to the range of the
   * field's wire type.
   *
   * {@link SettingField.ForceEnabled}, {@link SettingField.AmplifierGain},
   * {@link SettingField.PinMode} and {@link SettingField.ResetCenterOnZ0} only
   * take effect, and read back with the new value, after
   * {@link WheelApi.saveAndReboot}.
   *
   * @param field - The setting field to write.
   * @param index - Index for array settings, such as the pin for
   * {@link SettingField.PinMode}; `0` for other settings.
   * @param value - The value to write.
   * @throws Error if the device is not connected.
   * @throws RangeError if `field` is not a known setting, `index` is not an
   * integer in `[0, 255]` or `value` is not a finite number.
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
   * The device falls back to its default mode when direct control reports
   * stop, so send them continuously while direct control is in use.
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
   * Sends the firmware activation key to the device. Nothing is sent if the
   * device already reports itself as registered.
   *
   * @remarks
   * The device then saves its settings and reboots, so it disconnects.
   *
   * @param license - Three hexadecimal segments separated by `-`, for example
   * `"0123ABCD-4567EF01-89ABCDEF"`.
   * @throws Error if the device is not connected or the key is malformed.
   */
  public async sendFirmwareActivation(license: string): Promise<void> {
    const device = this.#requireDevice();
    const data = encodeFirmwareActivation(license);

    if (this.#lastState?.isRegistered === 1) {
      return;
    }

    await this.#sendData(device, data);
  }

  /**
   * Saves the current settings to flash and reboots the controller. Settings
   * that only apply on save take effect after the reboot.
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
    if (this.#device?.opened || this.#pendingConnections > 0) {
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
    // Also seen by a connection in progress, which then fails.
    this.#unplugged.add(event.device);
    if (event.device === this.#device) {
      void this.disconnect();
    }
  };

  #handleInputReport = (event: HIDInputReportEvent) => {
    try {
      if (!isGenericReport(event.reportId)) {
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
   * Runs `task` after every connect and disconnect queued before it, so that
   * overlapping calls (for example {@link WheelApi.tryAutoConnect} racing a
   * `connect` event on page load) cannot interleave.
   */
  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    // Keep the queue alive after a failure; the caller still sees the error.
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  #openDevice(device: HIDDevice): Promise<void> {
    this.#pendingConnections++;
    return this.#enqueue(() => this.#openDeviceNow(device)).finally(() => {
      this.#pendingConnections--;
    });
  }

  async #openDeviceNow(device: HIDDevice): Promise<void> {
    if (this.#destroyed) {
      throw new Error("WheelApi has been destroyed");
    }

    if (this.#device === device && device.opened) {
      return;
    }

    // Release the previous device so its input reports do not keep arriving.
    await this.#disconnectNow();

    this.#unplugged.delete(device);
    const openedHere = !device.opened;
    if (openedHere) {
      try {
        await device.open();
      } catch (error) {
        throw new Error("Failed to open device", { cause: error });
      }
    }

    // Cache the motion range. Not fatal: positionDegrees stays null until the
    // motion range is known.
    let motionRange: number | null = null;
    try {
      const view = await this.#readFeatureReport(
        device,
        ReportType.EffectSettingsFeature,
      );
      motionRange = parseEffectSettings(view).motionRange;
    } catch {
      // Leave the motion range unknown.
    }

    // The instance may have been destroyed, or the device unplugged, while
    // the device was opening.
    if (this.#destroyed || this.#unplugged.has(device)) {
      if (openedHere) {
        await device.close().catch(() => undefined);
      }
      throw new Error(
        this.#destroyed
          ? "WheelApi has been destroyed"
          : "Device was disconnected while connecting",
      );
    }

    this.#device = device;
    this.#lastState = null;
    this.#cachedMotionRange = motionRange;
    device.addEventListener("inputreport", this.#handleInputReport);
    this.emit("deviceConnected", device);
  }

  async #disconnectNow(): Promise<void> {
    const device = this.#device;
    if (!device) {
      return;
    }

    this.#device = null;
    this.#lastState = null;
    this.#cachedMotionRange = null;
    device.removeEventListener("inputreport", this.#handleInputReport);

    try {
      await device.close();
    } catch {
      // Closing fails if the device is already gone (for example unplugged);
      // it is released either way.
    }
    this.emit("deviceDisconnected", device);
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

  #getFeatureReport(reportId: ReportType): Promise<DataView> {
    return this.#readFeatureReport(this.#requireDevice(), reportId);
  }

  async #readFeatureReport(
    device: HIDDevice,
    reportId: ReportType,
  ): Promise<DataView> {
    const view = await device.receiveFeatureReport(reportId);
    return featureReportPayload(view, reportId);
  }
}
