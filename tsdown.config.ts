import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "browser",
  dts: true,
  exports: true,
  clean: true,
  // The public typings reference WebHID globals (HIDDevice, ...), which live in
  // @types/w3c-web-hid. tsdown drops triple-slash directives from src, so the
  // reference is added to the emitted .d.ts here.
  banner: { dts: '/// <reference types="w3c-web-hid" />' },
});
