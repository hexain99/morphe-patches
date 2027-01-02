// What the app runs on, from the native modules that Crack's own code reads it from. They are asked
// directly and not through Crack's modules, so that an error from before those load has it too.
import { errorMessage, text } from '../../lib/util.ts';

/** Each is undefined when its native module is missing or fails. */
export interface Environment {
  /** Crack's version, such as "2.2.13". */
  crackVersion?: string;
  /** The ID of the hot update that runs, or the APK's minimum bundle ID when its own bundle does. */
  bundleId?: string;
  /** Android's version, such as "15". */
  osVersion?: string;
  /** The CPU architecture the device prefers, such as "arm64-v8a". */
  abi?: string;
}

interface NativeModules {
  /** hot-updater's, which answers no bundle ID while the APK's own bundle runs. */
  HotUpdater: {
    getBundleId: () => string | null;
    getConstants: () => { APP_VERSION?: string | null; MIN_BUNDLE_ID: string };
  };
  /** React Native's. */
  PlatformConstants: { getConstants: () => { Release: string } };
  /** react-native-device-info's. */
  RNDeviceInfo: { getSupportedAbisSync: () => Array<string> };
}

declare global {
  // The ways to a native module that React Native installs before any script runs (module 32).
  var __turboModuleProxy:
    | (<Name extends keyof NativeModules>(name: Name) => NativeModules[Name] | null)
    | undefined;
  var nativeModuleProxy: Partial<NativeModules> | undefined;
}

export function readEnvironment(warn: (message: string) => void): Environment {
  function read<Name extends keyof NativeModules>(
    name: Name,
    value: (module: NativeModules[Name]) => unknown,
  ): string | undefined {
    try {
      const module = globalThis.__turboModuleProxy?.(name) ?? globalThis.nativeModuleProxy?.[name];
      if (module) {
        return text(value(module)) || undefined;
      }
      warn(`No native module ${name}`);
    } catch (error) {
      warn(`Cannot read the environment from ${name}: ${errorMessage(error)}`);
    }
    return undefined;
  }

  return {
    crackVersion: read('HotUpdater', (updater) => updater.getConstants().APP_VERSION),
    bundleId: read(
      'HotUpdater',
      (updater) => updater.getBundleId() || updater.getConstants().MIN_BUNDLE_ID,
    ),
    osVersion: read('PlatformConstants', (platform) => platform.getConstants().Release),
    abi: read('RNDeviceInfo', (device) => device.getSupportedAbisSync()[0]),
  };
}
