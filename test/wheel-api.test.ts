import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AmplifierGain, PinMode, SettingField } from "../src/enums";
import { REPORT_SIZE } from "../src/internal/protocol";
import type { DeviceState } from "../src/types";
import { WheelApi } from "../src/wheel-api";
import {
  type FakeHid,
  FakeHidDevice,
  installFakeHid,
  payload,
} from "./fake-hid";

// Report IDs and command bytes from the reference wheel_api.h. They are
// spelled out here instead of imported so the tests check the wire format
// independently of src/protocol.ts.
const REPORT_GENERIC_INPUT_OUTPUT = 0xa3;
const REPORT_HARDWARE_SETTINGS_FEATURE = 0x21;
const REPORT_EFFECT_SETTINGS_FEATURE = 0x22;
const REPORT_FIRMWARE_LICENSE_FEATURE = 0x25;
const REPORT_GPIO_SETTINGS_FEATURE = 0xa1;
const REPORT_ADC_SETTINGS_FEATURE = 0xa2;

const DATA_COMMAND_REBOOT = 0x01;
const DATA_COMMAND_SAVE_SETTINGS = 0x02;
const DATA_COMMAND_DFU_MODE = 0x03;
const DATA_COMMAND_RESET_CENTER = 0x04;
const DATA_OVERRIDE_DATA = 0x10;
const DATA_FIRMWARE_ACTIVATION_DATA = 0x13;
const DATA_SETTINGS_FIELD_DATA = 0x14;

let hid: FakeHid;
let device: FakeHidDevice;
let wheel: WheelApi;

beforeEach(() => {
  hid = installFakeHid();
  device = new FakeHidDevice();
  hid.pickerResult = [device];
  wheel = new WheelApi();
});

afterEach(async () => {
  await wheel.destroy();
  vi.unstubAllGlobals();
});

function setMotionRange(target: FakeHidDevice, degrees: number): void {
  target.featureReports.set(
    REPORT_EFFECT_SETTINGS_FEATURE,
    payload((v) => {
      v.setUint16(0, degrees, true);
    }),
  );
}

async function connected(): Promise<void> {
  setMotionRange(device, 900);
  await expect(wheel.connect()).resolves.toBe(true);
}

describe("support detection", () => {
  it("throws when WebHID is unavailable", () => {
    vi.stubGlobal("navigator", {});
    expect(WheelApi.isSupported()).toBe(false);
    expect(() => new WheelApi()).toThrow("WebHID is not available");
    // Restore for afterEach, which destroys the instance from beforeEach.
    vi.stubGlobal("navigator", { hid });
  });

  it("reports no support when navigator is undefined", () => {
    vi.stubGlobal("navigator", undefined);
    expect(WheelApi.isSupported()).toBe(false);
    expect(() => new WheelApi()).toThrow("WebHID is not available");
    vi.stubGlobal("navigator", { hid });
  });
});

describe("connection", () => {
  it("returns false when the picker is closed without a selection", async () => {
    hid.pickerResult = [];
    await expect(wheel.connect()).resolves.toBe(false);
    expect(wheel.isConnected).toBe(false);
  });

  it("filters the picker to the vendor interface", async () => {
    await connected();
    expect(hid.requestDevice).toHaveBeenCalledWith({
      filters: [
        { vendorId: 1115, productId: 22999, usagePage: 0xff72, usage: 0xa1 },
      ],
    });
  });

  it("opens the device, caches the motion range and emits deviceConnected", async () => {
    const onConnected = vi.fn();
    wheel.on("deviceConnected", onConnected);

    await connected();

    expect(device.open).toHaveBeenCalledOnce();
    expect(wheel.isConnected).toBe(true);
    expect(onConnected).toHaveBeenCalledWith(device);
  });

  it("rejects with the original error as cause when open() fails", async () => {
    const failure = new DOMException("busy", "InvalidStateError");
    device.open.mockRejectedValueOnce(failure);

    const result = wheel.connect();

    await expect(result).rejects.toThrow("Failed to open device");
    await expect(result).rejects.toMatchObject({ cause: failure });
    expect(wheel.isConnected).toBe(false);
  });

  it("disconnects the previous device before opening another", async () => {
    await connected();
    const second = new FakeHidDevice();
    setMotionRange(second, 900);
    hid.pickerResult = [second];
    const onDisconnected = vi.fn();
    wheel.on("deviceDisconnected", onDisconnected);

    await wheel.connect();

    expect(device.close).toHaveBeenCalledOnce();
    expect(onDisconnected).toHaveBeenCalledWith(device);

    // Reports from the old device must no longer reach listeners.
    const onState = vi.fn();
    wheel.on("stateReceived", onState);
    device.emitInputReport(REPORT_GENERIC_INPUT_OUTPUT, payload());
    expect(onState).not.toHaveBeenCalled();
  });

  it("serializes overlapping opens of the same device", async () => {
    setMotionRange(device, 900);
    hid.authorizedDevices = [device];

    await Promise.all([wheel.tryAutoConnect(), wheel.tryAutoConnect()]);

    expect(device.open).toHaveBeenCalledOnce();
  });

  it("does not connect a device that is unplugged while connecting", async () => {
    setMotionRange(device, 900);
    const onConnected = vi.fn();
    wheel.on("deviceConnected", onConnected);
    device.receiveFeatureReport.mockImplementationOnce(async () => {
      hid.dispatchEvent(
        Object.assign(new Event("disconnect"), {
          device: device.asHidDevice(),
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      return new DataView(new ArrayBuffer(65));
    });

    await expect(wheel.connect()).rejects.toThrow(
      "Device was disconnected while connecting",
    );

    expect(onConnected).not.toHaveBeenCalled();
    expect(wheel.isConnected).toBe(false);
    const onState = vi.fn();
    wheel.on("stateReceived", onState);
    device.emitInputReport(REPORT_GENERIC_INPUT_OUTPUT, payload());
    expect(onState).not.toHaveBeenCalled();
  });

  it("tryAutoConnect picks the wheel among other authorized devices", async () => {
    setMotionRange(device, 900);
    hid.authorizedDevices = [new FakeHidDevice(0x1234), device];

    await expect(wheel.tryAutoConnect()).resolves.toBe(true);

    expect(device.open).toHaveBeenCalledOnce();
  });

  it("ignores connect events for other devices", async () => {
    const other = new FakeHidDevice(0x1234);
    const onConnected = vi.fn();
    wheel.on("deviceConnected", onConnected);

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: other.asHidDevice() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(other.open).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("ignores connect events while a wheel is connected", async () => {
    await connected();
    const second = new FakeHidDevice();

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: second.asHidDevice() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(second.open).not.toHaveBeenCalled();
    expect(device.close).not.toHaveBeenCalled();
  });

  it("emits error when automatic connection fails", async () => {
    const failure = new DOMException("busy", "InvalidStateError");
    device.open.mockRejectedValueOnce(failure);
    const onError = vi.fn();
    wheel.on("error", onError);

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: device.asHidDevice() }),
    );

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledOnce();
    });
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      message: "Failed to auto-connect to device",
    });
  });

  it("connects without a motion range when the settings cannot be read", async () => {
    device.receiveFeatureReport.mockRejectedValueOnce(new Error("read failed"));

    await expect(wheel.connect()).resolves.toBe(true);

    device.emitInputReport(
      REPORT_GENERIC_INPUT_OUTPUT,
      payload((v) => {
        v.setInt16(5, 5000, true);
      }),
    );
    expect(wheel.lastState?.positionDegrees).toBeNull();
    expect(wheel.positionDegrees).toBeNull();
  });

  it("ignores disconnect events for other devices", async () => {
    await connected();
    const other = new FakeHidDevice(0x1234);

    hid.dispatchEvent(
      Object.assign(new Event("disconnect"), { device: other.asHidDevice() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(wheel.isConnected).toBe(true);
    expect(device.close).not.toHaveBeenCalled();
  });

  it("uses a device that is already open without opening it again", async () => {
    setMotionRange(device, 900);
    device.opened = true;

    await expect(wheel.connect()).resolves.toBe(true);

    expect(device.open).not.toHaveBeenCalled();
    expect(wheel.isConnected).toBe(true);
  });

  it("disconnect() does nothing when no device is connected", async () => {
    const onDisconnected = vi.fn();
    wheel.on("deviceDisconnected", onDisconnected);

    await wheel.disconnect();

    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it("emits deviceDisconnected once for overlapping disconnect() calls", async () => {
    await connected();
    const onDisconnected = vi.fn();
    wheel.on("deviceDisconnected", onDisconnected);

    await Promise.all([wheel.disconnect(), wheel.disconnect()]);

    expect(onDisconnected).toHaveBeenCalledTimes(1);
    expect(device.close).toHaveBeenCalledTimes(1);
  });

  it("stops connecting automatically after destroy()", async () => {
    setMotionRange(device, 900);
    await wheel.destroy();

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: device.asHidDevice() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(device.open).not.toHaveBeenCalled();
  });

  it("rejects a tryAutoConnect() pending when destroy() is called", async () => {
    hid.authorizedDevices = [device];

    const pending = wheel.tryAutoConnect();
    await wheel.destroy();

    await expect(pending).rejects.toThrow("WheelApi has been destroyed");
    expect(device.open).not.toHaveBeenCalled();
    expect(wheel.isConnected).toBe(false);
  });

  it("closes a device that finishes opening after destroy()", async () => {
    let finishOpening = (): void => undefined;
    device.open.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOpening = () => {
            device.opened = true;
            resolve();
          };
        }),
    );

    const pending = wheel.connect();
    await vi.waitFor(() => {
      expect(device.open).toHaveBeenCalled();
    });
    const destroying = wheel.destroy();
    finishOpening();
    await destroying;

    await expect(pending).rejects.toThrow("WheelApi has been destroyed");
    expect(device.opened).toBe(false);
    expect(wheel.isConnected).toBe(false);
  });

  it("still rejects with the destroy error when closing that device fails", async () => {
    let finishOpening = (): void => undefined;
    device.open.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOpening = () => {
            device.opened = true;
            resolve();
          };
        }),
    );
    device.close.mockRejectedValueOnce(new Error("Device unplugged"));

    const pending = wheel.connect();
    await vi.waitFor(() => {
      expect(device.open).toHaveBeenCalled();
    });
    const destroying = wheel.destroy();
    finishOpening();
    await destroying;

    await expect(pending).rejects.toThrow("WheelApi has been destroyed");
    expect(device.close).toHaveBeenCalledTimes(1);
  });

  it("finishes a pending connection before disconnect() runs", async () => {
    setMotionRange(device, 900);
    let finishOpening = (): void => undefined;
    device.open.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOpening = () => {
            device.opened = true;
            resolve();
          };
        }),
    );
    const events: string[] = [];
    wheel.on("deviceConnected", () => events.push("connected"));
    wheel.on("deviceDisconnected", () => events.push("disconnected"));

    const connecting = wheel.connect();
    await vi.waitFor(() => {
      expect(device.open).toHaveBeenCalled();
    });
    const disconnecting = wheel.disconnect();
    finishOpening();

    await expect(connecting).resolves.toBe(true);
    await disconnecting;
    expect(events).toEqual(["connected", "disconnected"]);
    expect(wheel.isConnected).toBe(false);
    expect(device.opened).toBe(false);
  });

  it("waits for a pending close before reconnecting the same device", async () => {
    hid.authorizedDevices = [device];
    await connected();
    let finishClosing = (): void => undefined;
    device.close.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClosing = () => {
            device.opened = false;
            resolve();
          };
        }),
    );

    const disconnecting = wheel.disconnect();
    const reconnecting = wheel.tryAutoConnect();
    await vi.waitFor(() => {
      expect(device.close).toHaveBeenCalled();
    });
    // Give the reconnect time to run while the close is still pending.
    await new Promise((resolve) => setTimeout(resolve, 10));
    finishClosing();

    await disconnecting;
    await expect(reconnecting).resolves.toBe(true);
    expect(device.open).toHaveBeenCalledTimes(2);
    expect(device.opened).toBe(true);
    expect(wheel.isConnected).toBe(true);
  });

  it("ignores a plugged-in wheel while another connection is in progress", async () => {
    const other = new FakeHidDevice();
    hid.authorizedDevices = [device];
    let finishOpening = (): void => undefined;
    device.open.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOpening = () => {
            device.opened = true;
            resolve();
          };
        }),
    );

    const connecting = wheel.tryAutoConnect();
    await vi.waitFor(() => {
      expect(device.open).toHaveBeenCalled();
    });
    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: other.asHidDevice() }),
    );
    finishOpening();

    await expect(connecting).resolves.toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(other.open).not.toHaveBeenCalled();
    expect(device.opened).toBe(true);
    expect(wheel.isConnected).toBe(true);
  });

  it("tryAutoConnect returns false when no authorized wheel exists", async () => {
    await expect(wheel.tryAutoConnect()).resolves.toBe(false);
  });

  it("connects automatically when an authorized wheel is plugged in", async () => {
    setMotionRange(device, 900);
    const onConnected = vi.fn();
    wheel.on("deviceConnected", onConnected);

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: device.asHidDevice() }),
    );

    await vi.waitFor(() => {
      expect(onConnected).toHaveBeenCalledWith(device);
    });
  });

  it("reports the autoConnect setting", async () => {
    expect(wheel.autoConnect).toBe(true);

    await wheel.destroy();
    wheel = new WheelApi({ autoConnect: false });
    expect(wheel.autoConnect).toBe(false);
  });

  it("does not connect automatically when autoConnect is false", async () => {
    await wheel.destroy();
    wheel = new WheelApi({ autoConnect: false });
    const onConnected = vi.fn();
    wheel.on("deviceConnected", onConnected);

    hid.dispatchEvent(
      Object.assign(new Event("connect"), { device: device.asHidDevice() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(device.open).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
    expect(wheel.isConnected).toBe(false);
  });

  it("still disconnects an unplugged wheel when autoConnect is false", async () => {
    await wheel.destroy();
    wheel = new WheelApi({ autoConnect: false });
    await connected();
    const onDisconnected = vi.fn();
    wheel.on("deviceDisconnected", onDisconnected);

    hid.dispatchEvent(
      Object.assign(new Event("disconnect"), { device: device.asHidDevice() }),
    );

    await vi.waitFor(() => {
      expect(onDisconnected).toHaveBeenCalledWith(device);
    });
    expect(wheel.isConnected).toBe(false);
  });

  it("disconnects when the device is unplugged", async () => {
    await connected();
    const onDisconnected = vi.fn();
    wheel.on("deviceDisconnected", onDisconnected);

    hid.dispatchEvent(
      Object.assign(new Event("disconnect"), { device: device.asHidDevice() }),
    );

    await vi.waitFor(() => {
      expect(onDisconnected).toHaveBeenCalledWith(device);
    });
    expect(wheel.lastState).toBeNull();
  });
});

describe("feature report parsing", () => {
  it("parses effect settings with the reference struct layout", async () => {
    await connected();
    device.featureReports.set(
      REPORT_EFFECT_SETTINGS_FEATURE,
      payload((v) => {
        v.setUint16(0, 1080, true); // MotionRange
        v.setUint16(2, 30, true); // StaticDampeningStrength
        v.setUint16(4, 40, true); // SoftStopDampeningStrength
        v.setUint8(6, 90); // TotalEffectStrength
        v.setUint8(7, 10); // IntegratedSpringStrength
        v.setUint8(8, 5); // SoftStopRange
        v.setUint8(9, 70); // SoftStopStrength
        v.setInt8(10, -1); // DirectXConstantDirection
        v.setUint8(11, 11); // DirectXSpringStrength
        v.setUint8(12, 12); // DirectXConstantStrength
        v.setUint8(13, 13); // DirectXPeriodicStrength
        v.setUint16(14, 25, true); // DynamicDampeningStrength
      }),
    );

    await expect(wheel.readEffectSettings()).resolves.toEqual({
      motionRange: 1080,
      staticDampeningStrength: 30,
      softStopDampeningStrength: 40,
      totalEffectStrength: 90,
      integratedSpringStrength: 10,
      softStopRange: 5,
      softStopStrength: 70,
      directXConstantDirection: -1,
      directXSpringStrength: 11,
      directXConstantStrength: 12,
      directXPeriodicStrength: 13,
      dynamicDampeningStrength: 25,
    });
  });

  it("parses hardware settings with the reference struct layout", async () => {
    await connected();
    device.featureReports.set(
      REPORT_HARDWARE_SETTINGS_FEATURE,
      payload((v) => {
        v.setUint16(0, 4096, true); // EncoderCPR
        v.setUint16(2, 300, true); // IntegralGain
        v.setUint8(4, 20); // ProportionalGain
        v.setUint8(5, 1); // ForceEnabled
        v.setUint8(6, 0); // DebugTorque
        v.setUint8(7, AmplifierGain.Gain20); // AmplifierGain
        v.setUint8(8, 50); // CalibrationMagnitude
        v.setUint8(9, 60); // CalibrationSpeed
        v.setUint8(10, 80); // PowerLimit
        v.setUint8(11, 70); // BrakingLimit
        v.setUint8(12, 15); // PositionSmoothing
        v.setUint8(13, 8); // SpeedBufferSize
        v.setInt8(14, -1); // EncoderDirection
        v.setInt8(15, 1); // ForceDirection
        v.setUint8(16, 7); // PolePairs
      }),
    );

    await expect(wheel.readHardwareSettings()).resolves.toEqual({
      encoderCPR: 4096,
      integralGain: 300,
      proportionalGain: 20,
      forceEnabled: 1,
      debugTorque: 0,
      amplifierGain: AmplifierGain.Gain20,
      calibrationMagnitude: 50,
      calibrationSpeed: 60,
      powerLimit: 80,
      brakingLimit: 70,
      positionSmoothing: 15,
      speedBufferSize: 8,
      encoderDirection: -1,
      forceDirection: 1,
      polePairs: 7,
    });
  });

  it("parses GPIO settings with the reference struct layout", async () => {
    await connected();
    device.featureReports.set(
      REPORT_GPIO_SETTINGS_FEATURE,
      payload((v) => {
        v.setUint8(0, 1); // ExtensionMode
        v.setUint8(1, PinMode.SpiCs); // PinMode[0]
        v.setUint8(10, PinMode.Reboot); // PinMode[9]
        v.setUint8(11, 2); // ButtonMode[0]
        v.setUint8(42, 1); // ButtonMode[31]
        v.setUint8(43, 3); // SpiMode
        v.setUint8(44, 1); // SpiLatchMode
        v.setUint8(45, 9); // SpiLatchDelay
        v.setUint8(46, 4); // SpiClkPulseLength
      }),
    );

    const gpio = await wheel.readGpioExtensionSettings();

    expect(gpio.extensionMode).toBe(1);
    expect(gpio.pinMode).toHaveLength(10);
    expect(gpio.pinMode[0]).toBe(PinMode.SpiCs);
    expect(gpio.pinMode[9]).toBe(PinMode.Reboot);
    expect(gpio.buttonMode).toHaveLength(32);
    expect(gpio.buttonMode[0]).toBe(2);
    expect(gpio.buttonMode[31]).toBe(1);
    expect(gpio.spiMode).toBe(3);
    expect(gpio.spiLatchMode).toBe(1);
    expect(gpio.spiLatchDelay).toBe(9);
    expect(gpio.spiClkPulseLength).toBe(4);
  });

  it("parses ADC settings with the reference struct layout", async () => {
    await connected();
    device.featureReports.set(
      REPORT_ADC_SETTINGS_FEATURE,
      payload((v) => {
        [100, 200, 300].forEach((x, i) => {
          v.setUint16(i * 2, x, true); // RAxisMin[3]
        });
        [4000, 4001, 4002].forEach((x, i) => {
          v.setUint16(6 + i * 2, x, true); // RAxisMax[3]
        });
        [10, 20, 30].forEach((x, i) => {
          v.setUint8(12 + i, x); // RAxisSmoothing[3]
        });
        [1, 2, 3].forEach((x, i) => {
          v.setUint8(15 + i, x); // RAxisToButtonLow[3]
        });
        [97, 98, 99].forEach((x, i) => {
          v.setUint8(18 + i, x); // RAxisToButtonHigh[3]
        });
        [0, 1, 0].forEach((x, i) => {
          v.setUint8(21 + i, x); // RAxisInvert[3]
        });
      }),
    );

    await expect(wheel.readAdcExtensionSettings()).resolves.toEqual({
      rAxisMin: [100, 200, 300],
      rAxisMax: [4000, 4001, 4002],
      rAxisSmoothing: [10, 20, 30],
      rAxisToButtonLow: [1, 2, 3],
      rAxisToButtonHigh: [97, 98, 99],
      rAxisInvert: [0, 1, 0],
    });
  });

  it("parses the firmware license with the reference struct layout", async () => {
    await connected();
    device.featureReports.set(
      REPORT_FIRMWARE_LICENSE_FEATURE,
      payload((v) => {
        [1, 26, 1, 1].forEach((x, i) => {
          v.setUint8(i, x); // FirmwareVersion
        });
        [0xdeadbeef, 0x01234567, 0x89abcdef].forEach((x, i) => {
          v.setUint32(4 + i * 4, x, true); // SerialKey[3]
        });
        [1, 2, 3].forEach((x, i) => {
          v.setUint32(16 + i * 4, x, true); // DeviceId[3]
        });
        v.setUint8(28, 1); // IsRegistered
      }),
    );

    await expect(wheel.readFirmwareLicense()).resolves.toEqual({
      firmwareVersion: { releaseType: 1, major: 26, minor: 1, patch: 1 },
      serialKey: [0xdeadbeef, 0x01234567, 0x89abcdef],
      deviceId: [1, 2, 3],
      isRegistered: 1,
    });
  });

  it("parses reports returned without the report ID prefix", async () => {
    await connected();
    device.includeReportIdInFeatureReports = false;
    setMotionRange(device, 540);

    const settings = await wheel.readEffectSettings();

    expect(settings.motionRange).toBe(540);
  });

  it("does not mistake a payload byte equal to the report ID for a prefix", async () => {
    await connected();
    device.includeReportIdInFeatureReports = false;
    // 802 = 0x0322, whose little-endian first byte is the report ID 0x22.
    setMotionRange(device, 802);

    const settings = await wheel.readEffectSettings();

    expect(settings.motionRange).toBe(802);
  });

  it("rejects truncated feature reports", async () => {
    await connected();
    device.featureReports.set(
      REPORT_EFFECT_SETTINGS_FEATURE,
      new Uint8Array(10),
    );

    await expect(wheel.readEffectSettings()).rejects.toThrow("too short");
  });

  it("reads all settings groups", async () => {
    await connected();
    const all = await wheel.readAllSettings();
    expect(Object.keys(all).sort()).toEqual([
      "adc",
      "effects",
      "gpio",
      "hardware",
    ]);
  });
});

describe("input reports", () => {
  function statePayload(position: number, torque: number): Uint8Array {
    return payload((v) => {
      [2, 26, 1, 1].forEach((x, i) => {
        v.setUint8(i, x); // FirmwareVersion
      });
      v.setUint8(4, 1); // IsRegistered
      v.setInt16(5, position, true); // Position
      v.setInt16(7, torque, true); // Torque
    });
  }

  it("parses the device state and derives degrees and normalized torque", async () => {
    await connected(); // motion range 900
    const states: DeviceState[] = [];
    wheel.on("stateReceived", (s) => states.push(s));

    device.emitInputReport(
      REPORT_GENERIC_INPUT_OUTPUT,
      statePayload(5000, -2500),
    );

    expect(states).toEqual([
      {
        firmwareVersion: { releaseType: 2, major: 26, minor: 1, patch: 1 },
        isRegistered: 1,
        position: 5000,
        torque: -2500,
        positionDegrees: 225, // 5000 / 10000 * (900 / 2)
        torqueNormalized: -25,
      },
    ]);
    expect(wheel.positionDegrees).toBe(225);
    expect(wheel.torqueNormalized).toBe(-25);
    expect(wheel.firmwareVersion).toBe("26.1.1");
    expect(wheel.firmwareReleaseType).toBe(2);
  });

  it("returns null from the state getters before any report", async () => {
    await connected();

    expect(wheel.lastState).toBeNull();
    expect(wheel.positionDegrees).toBeNull();
    expect(wheel.torqueNormalized).toBeNull();
    expect(wheel.firmwareVersion).toBeNull();
    expect(wheel.firmwareReleaseType).toBeNull();
  });

  it("ignores input reports with other report IDs", async () => {
    await connected();
    const onState = vi.fn();
    wheel.on("stateReceived", onState);

    device.emitInputReport(0x01, statePayload(1, 1));

    expect(onState).not.toHaveBeenCalled();
  });

  it("returns copies from lastState", async () => {
    await connected();
    device.emitInputReport(REPORT_GENERIC_INPUT_OUTPUT, statePayload(0, 0));

    const copy = wheel.lastState as DeviceState;
    copy.firmwareVersion.major = 99;

    expect(wheel.lastState?.firmwareVersion.major).toBe(26);
  });

  it("emits error instead of throwing when a report cannot be parsed", async () => {
    await connected();
    const onError = vi.fn();
    wheel.on("error", onError);

    device.emitInputReport(REPORT_GENERIC_INPUT_OUTPUT, new Uint8Array(2));

    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("sendSetting", () => {
  it("throws when not connected", async () => {
    await expect(
      wheel.sendSetting(SettingField.MotionRange, 0, 900),
    ).rejects.toThrow("Device is not connected");
  });

  it("encodes a uint16 setting little-endian after the header", async () => {
    await connected();

    await wheel.sendSetting(SettingField.MotionRange, 0, 1080);

    const { reportId, data } = device.lastSent;
    expect(reportId).toBe(REPORT_GENERIC_INPUT_OUTPUT);
    expect(data).toHaveLength(REPORT_SIZE);
    expect([...data.subarray(0, 5)]).toEqual([
      DATA_SETTINGS_FIELD_DATA,
      SettingField.MotionRange,
      0,
      1080 & 0xff,
      1080 >> 8,
    ]);
  });

  it("encodes int8 settings as two's complement", async () => {
    await connected();

    await wheel.sendSetting(SettingField.EncoderDirection, 0, -1);

    expect(device.lastSent.data[3]).toBe(0xff);
  });

  it("writes the index for array settings", async () => {
    await connected();

    await wheel.sendSetting(SettingField.PinMode, 7, PinMode.Analog);

    expect([...device.lastSent.data.subarray(1, 4)]).toEqual([
      SettingField.PinMode,
      7,
      PinMode.Analog,
    ]);
  });

  it("rounds and clamps to the wire type", async () => {
    await connected();

    await wheel.sendSetting(SettingField.TotalEffectStrength, 0, 1.6);
    expect(device.lastSent.data[3]).toBe(2);

    await wheel.sendSetting(SettingField.TotalEffectStrength, 0, 300);
    expect(device.lastSent.data[3]).toBe(255);

    await wheel.sendSetting(SettingField.TotalEffectStrength, 0, -5);
    expect(device.lastSent.data[3]).toBe(0);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects %s without sending anything",
    async (value) => {
      await connected();

      await expect(
        wheel.sendSetting(SettingField.MotionRange, 0, value),
      ).rejects.toBeInstanceOf(RangeError);
      expect(device.sendReport).not.toHaveBeenCalled();
    },
  );

  it.each([-1, 256, 1.5, Number.NaN])("rejects index %s", async (index) => {
    await connected();

    await expect(
      wheel.sendSetting(SettingField.PinMode, index, 1),
    ).rejects.toBeInstanceOf(RangeError);
    expect(device.sendReport).not.toHaveBeenCalled();
  });

  it.each([14, 99])("rejects unknown field %s", async (field) => {
    await connected();

    await expect(
      wheel.sendSetting(field as SettingField, 0, 1),
    ).rejects.toThrow("field must be a known SettingField");
    expect(device.sendReport).not.toHaveBeenCalled();
  });

  it("updates the cached motion range with the value written", async () => {
    await connected();
    device.emitInputReport(
      REPORT_GENERIC_INPUT_OUTPUT,
      payload((v) => {
        v.setInt16(5, 10000, true); // full right
      }),
    );

    await wheel.sendSetting(SettingField.MotionRange, 0, 540.4);

    expect(wheel.positionDegrees).toBe(270);
  });
});

describe("sendDirectControl", () => {
  it("encodes forces after the override command byte", async () => {
    await connected();

    await wheel.sendDirectControl({
      springForce: -10000,
      constantForce: 2500,
      periodicForce: 1,
      forceDrop: 40,
    });

    const view = new DataView(device.lastSent.data.buffer);
    expect(device.lastSent.reportId).toBe(REPORT_GENERIC_INPUT_OUTPUT);
    expect(view.getUint8(0)).toBe(DATA_OVERRIDE_DATA);
    expect(view.getInt16(1, true)).toBe(-10000);
    expect(view.getInt16(3, true)).toBe(2500);
    expect(view.getInt16(5, true)).toBe(1);
    expect(view.getUint8(7)).toBe(40);
  });

  it("clamps forces to their documented ranges", async () => {
    await connected();

    await wheel.sendDirectControl({
      springForce: 20000,
      constantForce: -20000,
      periodicForce: 0,
      forceDrop: 150,
    });

    const view = new DataView(device.lastSent.data.buffer);
    expect(view.getInt16(1, true)).toBe(10000);
    expect(view.getInt16(3, true)).toBe(-10000);
    expect(view.getUint8(7)).toBe(100);
  });

  it("rejects non-finite forces without sending anything", async () => {
    await connected();

    await expect(
      wheel.sendDirectControl({
        springForce: Number.NaN,
        constantForce: 0,
        periodicForce: 0,
        forceDrop: 0,
      }),
    ).rejects.toThrow("springForce must be a finite number");
    expect(device.sendReport).not.toHaveBeenCalled();
  });
});

describe("commands", () => {
  it.each([
    ["rebootController", DATA_COMMAND_REBOOT],
    ["saveAndReboot", DATA_COMMAND_SAVE_SETTINGS],
    ["switchToDfu", DATA_COMMAND_DFU_MODE],
    ["resetWheelCenter", DATA_COMMAND_RESET_CENTER],
  ] as const)("%s sends command %i", async (method, command) => {
    await connected();

    await wheel[method]();

    const { reportId, data } = device.lastSent;
    expect(reportId).toBe(REPORT_GENERIC_INPUT_OUTPUT);
    expect(data).toHaveLength(REPORT_SIZE);
    expect(data[0]).toBe(command);
    expect(data.subarray(1).every((b) => b === 0)).toBe(true);
  });
});

describe("sendFirmwareActivation", () => {
  it("encodes the three key segments little-endian after the command byte", async () => {
    await connected();

    await expect(
      wheel.sendFirmwareActivation("DEADBEEF-01234567-89abcdef"),
    ).resolves.toBeUndefined();

    const view = new DataView(device.lastSent.data.buffer);
    expect(view.getUint8(0)).toBe(DATA_FIRMWARE_ACTIVATION_DATA);
    expect(view.getUint32(1, true)).toBe(0xdeadbeef);
    expect(view.getUint32(5, true)).toBe(0x01234567);
    expect(view.getUint32(9, true)).toBe(0x89abcdef);
  });

  it("sends nothing when the device is already registered", async () => {
    await connected();
    device.emitInputReport(
      REPORT_GENERIC_INPUT_OUTPUT,
      payload((v) => {
        v.setUint8(4, 1); // IsRegistered
      }),
    );

    await wheel.sendFirmwareActivation("DEADBEEF-01234567-89abcdef");

    expect(device.sendReport).not.toHaveBeenCalled();
  });

  it("rejects a malformed key even when the device is already registered", async () => {
    await connected();
    device.emitInputReport(
      REPORT_GENERIC_INPUT_OUTPUT,
      payload((v) => {
        v.setUint8(4, 1); // IsRegistered
      }),
    );

    await expect(wheel.sendFirmwareActivation("not-a-key")).rejects.toThrow(
      "Invalid license format",
    );
  });

  it("accepts segments shorter than 8 digits", async () => {
    await connected();

    await wheel.sendFirmwareActivation("1-a-FF");

    const view = new DataView(device.lastSent.data.buffer);
    expect(view.getUint32(1, true)).toBe(0x1);
    expect(view.getUint32(5, true)).toBe(0xa);
    expect(view.getUint32(9, true)).toBe(0xff);
  });

  it.each([
    "",
    "DEADBEEF-01234567",
    "DEADBEEF-01234567-89ABCDEG",
    "DEADBEEF-01234567-123456789",
    "DEADBEEF--89ABCDEF",
  ])("rejects malformed key %j", async (key) => {
    await connected();

    await expect(wheel.sendFirmwareActivation(key)).rejects.toThrow(
      "Invalid license format",
    );
    expect(device.sendReport).not.toHaveBeenCalled();
  });
});
