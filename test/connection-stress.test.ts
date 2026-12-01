import { afterEach, expect, it, vi } from "vitest";

import { SettingField } from "../src/enums";
import { WheelApi } from "../src/wheel-api";
import { FakeHidDevice, installFakeHid, payload } from "./fake-hid";

// Runs random sequences of connection operations with random timing and
// checks invariants that must always hold. Seeds are fixed, so a failure
// names a sequence that can be replayed.

const SEQUENCES = 50;
const MAX_DELAY_MS = 3;
const SETTLE_MS = 40;

const EXPECTED_ERRORS = [
  "Device is not connected",
  "WheelApi has been destroyed",
  "Device was disconnected while connecting",
  "Failed to open device",
  "Failed to auto-connect to device",
  "Device closed",
];

afterEach(() => {
  vi.unstubAllGlobals();
});

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A fake wheel with random latency that behaves like a closed device. */
function slowDevice(
  rand: () => number,
  inputListeners: Map<FakeHidDevice, number>,
): FakeHidDevice {
  const device = new FakeHidDevice();
  const latency = () => sleep(Math.floor(rand() * MAX_DELAY_MS));
  const readFeature = device.receiveFeatureReport.getMockImplementation();
  inputListeners.set(device, 0);

  const add = device.addEventListener.bind(device);
  const remove = device.removeEventListener.bind(device);
  device.addEventListener = (type: string, listener: EventListener) => {
    if (type === "inputreport") {
      inputListeners.set(device, (inputListeners.get(device) ?? 0) + 1);
    }
    add(type, listener);
  };
  device.removeEventListener = (type: string, listener: EventListener) => {
    if (type === "inputreport") {
      inputListeners.set(device, (inputListeners.get(device) ?? 0) - 1);
    }
    remove(type, listener);
  };

  device.open.mockImplementation(async () => {
    await latency();
    device.opened = true;
  });
  device.close.mockImplementation(async () => {
    await latency();
    device.opened = false;
  });
  device.sendReport.mockImplementation(async () => {
    await latency();
    if (!device.opened) {
      throw new Error("Device closed");
    }
  });
  device.receiveFeatureReport.mockImplementation(async (reportId: number) => {
    await latency();
    if (!device.opened || !readFeature) {
      throw new Error("Device closed");
    }
    return readFeature(reportId);
  });
  return device;
}

async function runSequence(seed: number): Promise<string | null> {
  const rand = random(seed);
  const hid = installFakeHid();
  const inputListeners = new Map<FakeHidDevice, number>();
  const devices = [
    slowDevice(rand, inputListeners),
    slowDevice(rand, inputListeners),
  ];
  hid.authorizedDevices = [...devices];

  const wheel = new WheelApi({ autoConnect: rand() < 0.5 });
  const events: string[] = [];
  const unexpected: string[] = [];
  let destroyRequested = false;
  let destroyed = false;
  let eventsAfterDestroy = 0;
  const record = (event: string) => {
    events.push(event);
    if (destroyed) {
      eventsAfterDestroy++;
    }
  };
  const checkError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (!EXPECTED_ERRORS.some((expected) => message.includes(expected))) {
      unexpected.push(message);
    }
  };
  wheel.on("deviceConnected", () => {
    record("C");
  });
  wheel.on("deviceDisconnected", () => {
    record("D");
  });
  wheel.on("error", checkError);

  const pending: Promise<unknown>[] = [];
  const track = (operation: Promise<unknown>) => {
    pending.push(operation.catch(checkError));
  };
  const plug = (type: "connect" | "disconnect", device: FakeHidDevice) => {
    hid.dispatchEvent(
      Object.assign(new Event(type), { device: device.asHidDevice() }),
    );
  };

  const steps = 6 + Math.floor(rand() * 10);
  for (let step = 0; step < steps; step++) {
    const device = devices[Math.floor(rand() * devices.length)] ?? devices[0];
    if (!device) {
      break;
    }
    switch (Math.floor(rand() * 11)) {
      case 0:
        hid.pickerResult = rand() < 0.2 ? [] : [device];
        track(wheel.connect());
        break;
      case 1:
        track(wheel.tryAutoConnect());
        break;
      case 2:
        track(wheel.disconnect());
        break;
      case 3:
        plug("connect", device);
        break;
      case 4:
        device.opened = false;
        plug("disconnect", device);
        break;
      case 5:
        track(wheel.sendSetting(SettingField.MotionRange, 0, 900));
        break;
      case 6:
        track(wheel.readAllSettings());
        break;
      case 7:
        if (device.opened) {
          device.emitInputReport(0xa3, payload());
        }
        break;
      case 8:
        track(wheel.saveAndReboot());
        break;
      case 9:
        if (rand() < 0.15) {
          destroyRequested = true;
          track(
            wheel.destroy().then(() => {
              destroyed = true;
            }),
          );
        }
        break;
      default:
        break;
    }
    if (rand() < 0.5) {
      await sleep(Math.floor(rand() * 5));
    }
  }
  await Promise.all(pending);
  // Connections started by plug events are not in `pending`.
  await sleep(SETTLE_MS);
  await Promise.all(pending);

  const fail = (reason: string) =>
    `seed ${String(seed)}: ${reason} (events ${events.join("")})`;
  const balance =
    events.filter((e) => e === "C").length -
    events.filter((e) => e === "D").length;
  const listening = devices.filter((d) => (inputListeners.get(d) ?? 0) > 0);
  const open = devices.filter((d) => d.opened);

  if (events.some((e, i) => e !== (i % 2 === 0 ? "C" : "D"))) {
    return fail("connect and disconnect events do not alternate");
  }
  if (devices.some((d) => (inputListeners.get(d) ?? 0) > 1)) {
    return fail("a device has more than one input report listener");
  }
  if (wheel.isConnected !== (balance === 1)) {
    return fail("isConnected disagrees with the events");
  }
  const expectedOpen = wheel.isConnected ? 1 : 0;
  if (listening.length !== expectedOpen || open.length !== expectedOpen) {
    return fail("a device or listener was left over");
  }
  if (destroyRequested && (wheel.isConnected || eventsAfterDestroy > 0)) {
    return fail("activity after destroy()");
  }
  if (unexpected.length > 0) {
    return fail(`unexpected errors: ${unexpected.join("; ")}`);
  }
  if (!destroyRequested) {
    await wheel.destroy();
  }
  return null;
}

it("keeps connections consistent under random operation sequences", async () => {
  const failures: string[] = [];
  for (let seed = 1; seed <= SEQUENCES; seed++) {
    const failure = await runSequence(seed);
    if (failure) {
      failures.push(failure);
    }
    vi.unstubAllGlobals();
  }
  expect(failures).toEqual([]);
}, 30_000);
