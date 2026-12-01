import { type Mock, vi } from "vitest";

import { PID, VID } from "../src/constants";
import {
  INTERFACE_0_USAGE,
  INTERFACE_0_USAGE_PAGE,
  REPORT_SIZE,
} from "../src/internal/protocol";

export interface SentReport {
  reportId: number;
  data: Uint8Array;
}

/**
 * Minimal in-memory stand-in for a WebHID `HIDDevice` exposing the FFBeast
 * vendor interface. Only the members used by `WheelApi` are implemented.
 */
export class FakeHidDevice extends EventTarget {
  opened = false;
  readonly productId = PID;
  readonly productName = "FFBeast Wheel";
  readonly collections = [
    { usagePage: INTERFACE_0_USAGE_PAGE, usage: INTERFACE_0_USAGE },
  ];

  readonly sentReports: SentReport[] = [];

  /** Feature report payloads (without report ID), keyed by report ID. */
  readonly featureReports = new Map<number, Uint8Array>();

  /** Whether receiveFeatureReport() prefixes the data with the report ID. */
  includeReportIdInFeatureReports = true;

  // Like a real device, `opened` only becomes true once open() settles.
  open = vi.fn(async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    this.opened = true;
  });

  close = vi.fn((): Promise<void> => {
    this.opened = false;
    return Promise.resolve();
  });

  sendReport = vi.fn((reportId: number, data: BufferSource): Promise<void> => {
    this.sentReports.push({ reportId, data: toUint8Array(data) });
    return Promise.resolve();
  });

  receiveFeatureReport = vi.fn((reportId: number): Promise<DataView> => {
    // Unset reports behave like a device returning zeroed settings.
    const payload =
      this.featureReports.get(reportId) ?? new Uint8Array(REPORT_SIZE);
    const bytes = this.includeReportIdInFeatureReports
      ? Uint8Array.of(reportId, ...payload)
      : payload.slice();
    return Promise.resolve(new DataView(bytes.buffer));
  });

  /** @param vendorId - Use another vendor ID to simulate a non-wheel device. */
  constructor(readonly vendorId: number = VID) {
    super();
  }

  /** The payload of the most recently sent report. */
  get lastSent(): SentReport {
    const report = this.sentReports.at(-1);
    if (!report) {
      throw new Error("No report has been sent");
    }
    return report;
  }

  /** Emits an `inputreport` event as the browser would (no report ID byte). */
  emitInputReport(reportId: number, payload: Uint8Array): void {
    const event = Object.assign(new Event("inputreport"), {
      device: this,
      reportId,
      data: new DataView(payload.slice().buffer),
    });
    this.dispatchEvent(event);
  }

  /**
   * Makes the next `open()` wait until the returned function is called, to
   * test what happens while a device is opening.
   */
  holdOpen(): () => void {
    return this.#hold(this.open, true);
  }

  /** Makes the next `close()` wait until the returned function is called. */
  holdClose(): () => void {
    return this.#hold(this.close, false);
  }

  asHidDevice(): HIDDevice {
    return this as unknown as HIDDevice;
  }

  #hold(method: Mock<() => Promise<void>>, opened: boolean): () => void {
    let release = (): void => undefined;
    method.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            this.opened = opened;
            resolve();
          };
        }),
    );
    // Calls the resolver of the pending call, which exists once it started.
    return () => {
      release();
    };
  }
}

/** Fake `navigator.hid` whose picker and device list are test-controlled. */
export class FakeHid extends EventTarget {
  pickerResult: FakeHidDevice[] = [];
  authorizedDevices: FakeHidDevice[] = [];

  // The options are asserted through the mock's call history.
  requestDevice = vi.fn((): Promise<HIDDevice[]> =>
    Promise.resolve(this.pickerResult.map((d) => d.asHidDevice())),
  );

  getDevices = vi.fn((): Promise<HIDDevice[]> =>
    Promise.resolve(this.authorizedDevices.map((d) => d.asHidDevice())),
  );
}

/** Installs a fake `navigator.hid` for the current test. */
export function installFakeHid(): FakeHid {
  const hid = new FakeHid();
  vi.stubGlobal("navigator", { hid });
  return hid;
}

/** Builds a zero-filled feature payload of REPORT_SIZE bytes. */
export function payload(
  write: (view: DataView) => void = () => undefined,
): Uint8Array {
  const bytes = new Uint8Array(REPORT_SIZE);
  write(new DataView(bytes.buffer));
  return bytes;
}

function toUint8Array(data: BufferSource): Uint8Array {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data.slice(0));
  }
  return new Uint8Array(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
}
