// oxlint-disable import/no-duplicates -- see the bare imports below
import EventEmitter from 'node:events';

import type {
  ExecuteMethodMap,
  MethodMap,
  RouteMatcher,
  DefaultCreateSessionResult,
  StringRecord,
  ExternalDriver,
  W3CDriverCaps,
  DriverCaps,
  TimeoutValue,
} from '@appium/types';
import {BaseSimulator, type Simulator} from 'appium-ios-simulator';
import {validateWebInspectorPageSettings, type RemoteDebugger} from 'appium-remote-debugger';
import {WebDriverAgent, type WebDriverAgentArgs} from 'appium-webdriveragent';
import type {XcodeVersion} from 'appium-xcode';
import {BaseDriver, DeviceSettings, errors} from 'appium/driver.js';
import {util} from 'appium/support.js';
import {LRUCache} from 'lru-cache';

import {AppInfosCache} from './app-infos-cache.js';
import {bidiEventMap} from './bidi-event-map.js';
import * as activeAppInfoCommands from './commands/active-app-info.js';
import * as alertCommands from './commands/alert.js';
import * as appManagementCommands from './commands/app-management.js';
import * as appStringsCommands from './commands/app-strings.js';
import * as appearanceCommands from './commands/appearance.js';
import * as auditCommands from './commands/audit.js';
import * as automationSessionCommands from './commands/automation-session.js';
import * as batteryCommands from './commands/battery.js';
import * as biometricCommands from './commands/biometric.js';
import * as certificateCommands from './commands/certificate.js';
import * as clipboardCommands from './commands/clipboard.js';
import * as conditionCommands from './commands/condition.js';
import {SUPPORTED_EXTENSIONS} from './commands/constants.js';
import * as contentSizeCommands from './commands/content-size.js';
import * as contextCommands from './commands/context.js';
import {notifyBiDiContextChange} from './commands/context.js';
import * as deviceInfoCommands from './commands/device-info.js';
import * as displayCommands from './commands/display.js';
import * as elementCommands from './commands/element.js';
import * as executeCommands from './commands/execute.js';
import * as fileMovementCommands from './commands/file-movement.js';
import * as findCommands from './commands/find.js';
import * as generalCommands from './commands/general.js';
import * as geolocationCommands from './commands/geolocation.js';
import * as gestureCommands from './commands/gesture.js';
import {installAUT, onDownloadApp, onPostConfigureApp, parseOtherApps} from './commands/helpers/app.js';
import {handleMjpegOptions, type MJpegStream} from './commands/helpers/mjpeg.js';
import {getDriverInfo, printUser} from './commands/helpers/runtime.js';
import {removeAllSessionWebSocketHandlers, shouldSetInitialSafariUrl} from './commands/helpers/session.js';
import {DEFAULT_TIMEOUT_KEY, checkAppPresent, normalizeCommandTimeouts} from './commands/helpers/validation.js';
import * as increaseContrastCommands from './commands/increase-contrast.js';
import * as iohidCommands from './commands/iohid.js';
import * as keyboardCommands from './commands/keyboard.js';
import * as keychainsCommands from './commands/keychains.js';
import * as localizationCommands from './commands/localization.js';
import * as locationCommands from './commands/location.js';
import * as lockCommands from './commands/lock.js';
import * as logCommands from './commands/log.js';
import type {DriverLogs} from './commands/log.js';
import * as mediaStreamCommands from './commands/media-stream.js';
import * as memoryCommands from './commands/memory.js';
import * as navigationCommands from './commands/navigation.js';
import * as networkMonitorCommands from './commands/network-monitor.js';
import * as notificationsCommands from './commands/notifications.js';
import * as orientationCommands from './commands/orientation.js';
import * as pasteboardCommands from './commands/pasteboard.js';
import * as performanceCommands from './commands/performance.js';
import type {PerfRecorder} from './commands/performance.js';
import * as permissionsCommands from './commands/permissions.js';
import * as proxyHelperCommands from './commands/proxy-helper.js';
import * as recordAudioCommands from './commands/record-audio.js';
import type {AudioRecorder} from './commands/record-audio.js';
import * as recordScreenCommands from './commands/recordscreen.js';
import type {ScreenRecorder} from './commands/recordscreen.js';
import * as screenshotCommands from './commands/screenshots.js';
import * as simctlCommands from './commands/simctl.js';
import * as simulatorCommands from './commands/simulator.js';
import * as sourceCommands from './commands/source.js';
import * as systemMonitorCommands from './commands/system-monitor.js';
import type {WaitingAtoms, LogListener, FullContext} from './commands/types.js';
import * as voiceOverCommands from './commands/voiceover.js';
import * as watchCommands from './commands/watch.js';
import {isXcodebuildNeeded as isWdaXcodebuildNeeded} from './commands/wda/constants.js';
import {getDerivedDataPath} from './commands/wda/derived-data.js';
import {start} from './commands/wda/startup.js';
import {stop} from './commands/wda/stop.js';
import {getWdaLocalhostRoot} from './commands/wda/utils.js';
import * as webNativeBridgeCommands from './commands/web-native-bridge.js';
import * as webCommands from './commands/web.js';
import * as windowCommands from './commands/window.js';
import * as xctestRecordScreenCommands from './commands/xctest-record-screen.js';
import * as xctestCommands from './commands/xctest.js';
import {desiredCapConstraints, type XCUITestDriverConstraints, type XCUITestDriverOpts} from './desired-caps.js';
import {DeviceConnectionsFactory} from './device/device-connections-factory.js';
import {DeviceDiscovery, type DeviceDiscoveryResult} from './device/device-discovery.js';
import type {MediaStream} from './device/media-stream/stream.js';
import type {NetworkMonitorSession} from './device/network-monitor-session.js';
import {runRealDeviceReset, applySafariStartupArgs, detectUdid} from './device/real-device-driver-ops.js';
import type {RealDevice} from './device/real-device-management.js';
import {RemoteXPCFacade} from './device/remote-xpc/index.js';
import {SAFARI_BUNDLE_ID} from './device/safari-preferences.js';
import {
  createSim as createSimulator,
  getExistingSim as getExistingSimulator,
  runSimulatorReset,
  shutdownSimulator,
} from './device/simulator-management.js';
import type {SystemMonitorSession} from './device/system-monitor-session.js';
import {
  assertWdaHostPlatformSupported,
  assertWdaHostSessionCapsSupported,
  createWdaHostOps,
} from './device/wda-host-ops.js';
import {executeMethodMap} from './execute-method-map.js';
import {newMethodMap} from './method-map.js';
import {sessionClaimHandler} from './session-claim-handler.js';
import type {CalibrationCacheEntry, IConditionInducer, LifecycleData} from './types.js';
import {
  getAndCheckXcodeVersion,
  isEmpty,
  isPlainObject,
  getScriptTimeoutMs,
  isWatchOs,
  limitTimeoutMs,
  memoize,
  normalizePlatformVersion,
} from './utils/index.js';
import {AtomsBackend} from './web-execution/atoms-backend.js';
import {AutomationSessionBackend} from './web-execution/automation-session-backend.js';
import type {WebExecutionBackend} from './web-execution/types.js';
// Bare imports keep the `declare module` augmentations in the emitted `.d.ts` import graph
import './commands/active-app-info.js';
import './commands/alert.js';
import './commands/app-management.js';
import './commands/appearance.js';
import './commands/increase-contrast.js';
import './commands/content-size.js';
import './commands/audit.js';
import './commands/automation-session.js';
import './commands/battery.js';
import './commands/biometric.js';
import './commands/certificate.js';
import './commands/clipboard.js';
import './commands/condition.js';
import './commands/context.js';
import './commands/device-info.js';
import './commands/element.js';
import './commands/execute.js';
import './commands/simctl.js';
import './commands/simulator.js';
import './commands/file-movement.js';
import './commands/memory.js';
import './commands/find.js';
import './commands/general.js';
import './commands/app-strings.js';
import './commands/display.js';
import './commands/geolocation.js';
import './commands/voiceover.js';
import './commands/watch.js';
import './commands/gesture.js';
import './commands/iohid.js';
import './commands/keychains.js';
import './commands/keyboard.js';
import './commands/localization.js';
import './commands/location.js';
import './commands/lock.js';
import './commands/log.js';
import './commands/navigation.js';
import './commands/notifications.js';
import './commands/orientation.js';
import './commands/pasteboard.js';
import './commands/media-stream.js';
import './commands/network-monitor.js';
import './commands/system-monitor.js';
import './commands/performance.js';
import './commands/permissions.js';
import './commands/proxy-helper.js';
import './commands/record-audio.js';
import './commands/recordscreen.js';
import './commands/screenshots.js';
import './commands/source.js';
import './commands/web.js';
import './commands/window.js';
import './commands/web-native-bridge.js';
import './commands/wda/startup.js';
import './commands/wda/stop.js';
import './commands/wda/utils.js';
import './commands/xctest.js';
import './commands/xctest-record-screen.js';
// oxlint-enable import/no-duplicates

const defaultServerCaps = {
  webStorageEnabled: false,
  locationContextEnabled: false,
  browserName: '',
  platform: 'MAC',
  javascriptEnabled: true,
  databaseEnabled: false,
  takesScreenshot: true,
  networkConnectionEnabled: false,
};
const DEFAULT_SETTINGS = {
  nativeWebTap: false,
  nativeWebTapStrict: false,
  webActionsCoordinateSystem: 'legacy',
  useJSONSource: false,
  webScreenshotMode: 'native',
  webInspectorSettings: {},
  pageSourceExcludedAttributes: '',
  // `null` targets the main display
  currentDisplayId: null,
};
// This lock assures, that each driver session does not
// affect shared resources of the other parallel sessions
const SUPPORTED_ORIENATIONS = ['LANDSCAPE', 'PORTRAIT'];

/* eslint-disable no-useless-escape */
const NO_PROXY_NATIVE_LIST: RouteMatcher[] = [
  ['DELETE', /window/],
  ['GET', /^\/session\/[^\/]+$/],
  ['GET', /alert_text/],
  ['GET', /alert\/[^\/]+/],
  ['GET', /appium/],
  ['GET', /attribute/],
  ['GET', /context/],
  ['GET', /location/],
  ['GET', /log/],
  ['GET', /property/],
  ['GET', /screenshot/],
  ['GET', /size/],
  ['GET', /source/],
  ['GET', /timeouts$/],
  ['GET', /url/],
  ['GET', /window/],
  ['POST', /accept_alert/],
  ['POST', /actions$/],
  ['DELETE', /actions$/],
  ['POST', /alert_text/],
  ['POST', /alert\/[^\/]+/],
  ['POST', /appium/],
  ['POST', /appium\/device\/is_locked/],
  ['POST', /appium\/device\/lock/],
  ['POST', /appium\/device\/unlock/],
  ['POST', /back/],
  ['POST', /clear/],
  ['POST', /context/],
  ['POST', /dismiss_alert/],
  ['POST', /element\/active/], // MJSONWP get active element should proxy
  ['POST', /element$/],
  ['POST', /elements$/],
  ['POST', /execute/],
  ['POST', /keys/],
  ['POST', /log/],
  ['POST', /session\/[^\/]+\/location/], // geo location, but not element location
  ['POST', /shake/],
  ['POST', /timeouts/],
  ['POST', /url/],
  ['POST', /value/],
  ['POST', /window/],
  ['DELETE', /cookie/],
  ['GET', /cookie/],
  ['POST', /cookie/],
] as RouteMatcher[];

const NO_PROXY_WEB_LIST: RouteMatcher[] = [
  ['GET', /attribute/],
  ['GET', /element/],
  ['GET', /text/],
  ['GET', /title/],
  ['POST', /clear/],
  ['POST', /click/],
  ['POST', /element/],
  ['POST', /forward/],
  ['POST', /frame/],
  ['POST', /keys/],
  ['POST', /refresh/],
  ...NO_PROXY_NATIVE_LIST,
] as RouteMatcher[];
/* eslint-enable no-useless-escape */

export type W3CXCUITestDriverCaps = W3CDriverCaps<XCUITestDriverConstraints>;

export class XCUITestDriver
  extends BaseDriver<XCUITestDriverConstraints, StringRecord>
  implements ExternalDriver<XCUITestDriverConstraints, FullContext | string, StringRecord>
{
  // Compile-time check that every route maps to a command of this class
  static newMethodMap = newMethodMap satisfies MethodMap<XCUITestDriver>;

  static newBidiEvents = bidiEventMap;

  static executeMethodMap = executeMethodMap satisfies ExecuteMethodMap<XCUITestDriver>;

  /** @internal */
  declare opts: XCUITestDriverOpts;
  curWindowHandle: string | null | undefined;
  selectingNewPage: boolean | undefined;
  contexts: string[] = [];
  curContext: string | null = null;
  /** The last selected webview, which keeps owning the Safari log streams after a switch to native. */
  _lastWebviewContext: string | null = null;
  curWebFrames: string[];
  /** `curContext` before `mobile: startAutomationSession`, to restore it on stop. */
  _preAutomationSessionContext: string | null = null;

  _webviewCalibrationCache: CalibrationCacheEntry | null = null;
  /** Detect a context round trip even if the same page is current again when an async check finishes. */
  _webContextGeneration = 0;
  _supportsElementAttributes?: boolean;
  _supportsMultiElementAttributes?: boolean;
  _syslogWebsocketListener: ((logRecord: {message: string}) => void) | null = null;
  _perfRecorders: PerfRecorder[];
  /** @deprecated Always empty, will be removed */
  webElementsCache: LRUCache<any, any> = new LRUCache({max: 1});

  _conditionInducer: IConditionInducer | null = null; // Condition inducer facade that abstracts implementation details
  _waitingAtoms: WaitingAtoms;
  lifecycleData: LifecycleData;

  _audioRecorder: AudioRecorder | null;
  xcodeVersion: XcodeVersion | undefined;
  _networkMonitorSession: NetworkMonitorSession | null;
  _mediaStreams?: Map<string, MediaStream>;
  _endedMediaStreams?: Set<string>;
  _systemMonitorSession: SystemMonitorSession | null;
  _remoteXPCFacade: RemoteXPCFacade | null;
  _recentScreenRecorder!: ScreenRecorder | null;
  _device!: Simulator | RealDevice;
  _iosSdkVersion!: string | null;
  _wda: WebDriverAgent | null;
  _remote: RemoteDebugger | null;
  logs: DriverLogs;
  _bidiServerLogListener: LogListener | undefined;

  // Additional properties that were missing
  appInfosCache: AppInfosCache;
  doesSupportBidi: boolean;
  jwpProxyActive: boolean = false;
  proxyReqRes!: ((...args: any[]) => any) | null;
  safari: boolean = false;
  cachedWdaStatus: any;
  _currentUrl!: string | null;
  pageLoadMs!: number;
  landscapeWebCoordsOffset!: number;
  mjpegStream?: MJpegStream;
  // MJPEG frames do not identify their display, including frames queued before a reset.
  _hasUpdatedDisplaySelection = false;
  // Legacy UIA class names in xpath locators are only reported once per session.
  _hasWarnedAboutLegacyUiaXpath = false;

  readonly deviceConnectionsFactory: DeviceConnectionsFactory;

  // a plain value, not a command function
  override supportedLogTypes = logCommands.supportedLogTypes;

  private deletion?: Promise<void>;

  constructor(opts: XCUITestDriverOpts, shouldValidateCaps = true) {
    super(opts, shouldValidateCaps);

    this.deviceConnectionsFactory = new DeviceConnectionsFactory(this.log);

    this.locatorStrategies = [
      'xpath',
      'id',
      'name',
      'class name',
      '-ios predicate string',
      '-ios class chain',
      'accessibility id',
      'css selector',
    ];
    this.webLocatorStrategies = ['link text', 'css selector', 'tag name', 'link text', 'partial link text'];
    this.curWebFrames = [];
    this._perfRecorders = [];
    this.desiredCapConstraints = desiredCapConstraints;
    this._waitingAtoms = {
      count: 0,
      alertNotifier: new EventEmitter(),
      alertMonitor: undefined,
      alertMonitorAbortController: undefined,
    };
    this.resetProperties();
    this.settings = new DeviceSettings(DEFAULT_SETTINGS, this.onSettingsUpdate.bind(this));
    this.logs = {} as DriverLogs;
    this._networkMonitorSession = null;
    this._systemMonitorSession = null;
    this._remoteXPCFacade = null;
    this.lifecycleData = {};
    this._audioRecorder = null;
    this.appInfosCache = new AppInfosCache(this.log);
    this._remote = null;
    this.doesSupportBidi = true;
    this._wda = null;
  }

  // Getter methods
  get wda(): WebDriverAgent {
    if (!this._wda) {
      throw new Error('WebDriverAgent is not initialized');
    }
    return this._wda;
  }

  get remote(): RemoteDebugger {
    if (!this._remote) {
      throw new Error('Remote debugger is not initialized');
    }
    return this._remote;
  }

  /**
   * The web-execution backend for the currently active automation session, if any, otherwise
   * the atoms-based one. Re-evaluated on every access (no stale cached "which backend is
   * active" flag), so switching contexts and back automatically resumes routing through
   * whichever backend is actually live.
   *
   * An automation session drives its own, separately-created browsing context - starting one
   * never changes `curContext`, which stays pinned to whatever webview was active at the time
   * (tracked in `_preAutomationSessionContext`). So routing to the session is only correct while
   * `curContext` is still exactly that context: switching to a *different* webview - even a
   * sibling tab in the same app - must go through atoms for that tab instead, even while the
   * session keeps running in the background for its own.
   *
   * A fresh backend is constructed on every access rather than cached on the driver - both
   * backends are stateless wrappers, and caching would leave the driver holding a permanent
   * reference back to itself through `_atomsBackend`/`_automationSessionBackend`.
   *
   * Only ever consulted from inside a command handler's `isWebContext()` branch - a session
   * left running in the background can never be consulted by a native command by accident.
   */
  get _webExecutionBackend(): WebExecutionBackend {
    const automationSession = this._remote?.automationSession;
    return automationSession?.isStarted && this.curContext === this._preAutomationSessionContext
      ? new AutomationSessionBackend(automationSession)
      : new AtomsBackend(this);
  }

  get device(): Simulator | RealDevice {
    return this._device;
  }

  /**
   * Lazy per-session RemoteXPC facade (holds the cached tunnel/usbmux transport tier).
   *
   * @throws {Error} If this.opts.udid is not set.
   */
  get remoteXPCFacade(): RemoteXPCFacade {
    return this.getOrCreateRemoteXPCFacade();
  }

  override async onIpcInit(): Promise<void> {
    await sessionClaimHandler.registerActiveSession(this);
  }

  override async createSession(
    w3cCapabilities: W3CXCUITestDriverCaps,
  ): Promise<DefaultCreateSessionResult<XCUITestDriverConstraints>> {
    this.deletion = undefined;
    sessionClaimHandler.beginClaim(this);
    try {
      const [sessionId, initialCaps] = await super.createSession(w3cCapabilities);
      // BaseDriver assigns initial timeout capabilities directly, bypassing our setters.
      // Sync the value used by the remote debugger before starting the backend.
      this.setPageLoadTimeout(this.pageLoadTimeoutMs);
      let caps = initialCaps;

      // merge cli args to opts, and if we did merge any, revalidate opts to ensure the final set
      // is also consistent
      if (this.mergeCliArgsToOpts()) {
        this.validateDesiredCaps({...caps, ...this.cliArgs});
      }

      await this.resolveTargetDevice();
      await sessionClaimHandler.claimSessionUdid(this, async () => {
        await this.start();
        await this.setupSessionSettings();
        await handleMjpegOptions(this);
      });

      // merge server capabilities + desired capabilities
      caps = {...defaultServerCaps, ...caps};
      // update the udid with what is actually used
      caps.udid = this.opts.udid;

      return [sessionId, caps];
    } catch (e) {
      this.log.error((e as Error).stack ?? String(e));
      await this.deleteSession();
      throw e;
    }
  }

  override async deleteSession(sessionId?: string): Promise<void> {
    // A WDA DELETE timeout awaits startUnexpectedShutdown, which re-enters this method.
    // The nested call cannot await its own parent. Other callers share the cleanup.
    if (this.deletion && this.shutdownUnexpectedly) {
      return;
    }
    return (this.deletion ??= this.deleteSessionOnce(sessionId));
  }

  private async deleteSessionOnce(sessionId?: string): Promise<void> {
    sessionClaimHandler.unregisterActiveSession(this);
    if (!sessionClaimHandler.ownsDevice(this)) {
      // The owner still needs its WDA connections. Do not reset the device or release its ports.
      try {
        // Discovery may already have created a fresh, unbooted simulator for this request.
        if (this.lifecycleData.createSim && this.isSimulator()) {
          await (this.device as Simulator).delete();
        }
      } finally {
        await super.deleteSession(sessionId);
      }
      return;
    }
    // A new session on the same device waits for the teardown to complete before it starts
    await sessionClaimHandler.trackTeardown(this, async () => {
      // Finish each independent cleanup step before handing the device over. Report failures after all steps settle.
      const failures: unknown[] = [];
      const cleanup = async (step: string, action: () => unknown) => {
        try {
          await action();
        } catch (err) {
          this.log.warn(`Failed to ${step}: ${err instanceof Error ? err.message : String(err)}`);
          failures.push(err);
        }
      };
      await this.stopSessionServices(cleanup);
      await cleanup('stop WDA', () => this.stop());
      await cleanup('reset the device', () => this.resetSessionDevice());
      await cleanup('stop log capture', () => this.stopLogCapture());
      await cleanup('clear session state', () => this.clearSessionState());
      await cleanup('delete the base session', () => super.deleteSession(sessionId));
      if (failures.length > 1) {
        throw new AggregateError(failures, 'Multiple errors during session cleanup');
      }
      if (failures.length) {
        throw failures[0];
      }
    });
  }

  private async stopSessionServices(cleanup: (step: string, action: () => unknown) => Promise<void>): Promise<void> {
    await cleanup('remove WebSocket handlers', () => removeAllSessionWebSocketHandlers.call(this as any));
    for (const [name, recorder] of [
      ['screen', this._recentScreenRecorder],
      ['audio', this._audioRecorder],
    ] as const) {
      if (recorder) {
        await cleanup(`interrupt the ${name} recorder`, () => recorder.interrupt(true));
        await cleanup(`clean up the ${name} recorder`, () => recorder.cleanup());
      }
    }
    await cleanup('stop media streams', () => mediaStreamCommands.stopAllMediaStreams.call(this));
    await cleanup('stop the network monitor', () => this._networkMonitorSession?.interrupt());
    this._networkMonitorSession = null;
    await cleanup('stop the system monitor', () => this._systemMonitorSession?.interrupt());
    this._systemMonitorSession = null;
    await Promise.all(
      this._perfRecorders.map((recorder, index) =>
        cleanup(`stop performance recorder ${index}`, () => recorder.stop(true)),
      ),
    );
    this._perfRecorders = [];

    if (this._conditionInducer) {
      try {
        await this.disableConditionInducer();
      } catch (err) {
        this.log.warn(`Cannot disable condition inducer: ${(err as Error).message}`);
      }
    }
  }

  private async resetSessionDevice(): Promise<void> {
    if (this._remote) {
      this.log.debug('Found a remote debugger session. Removing...');
      await this.stopRemote();
    }

    if (this.opts.resetOnSessionStartOnly === false) {
      await this.runReset(true);
    }

    const simulatorDevice = this.isSimulator() ? (this.device as Simulator) : null;
    if (simulatorDevice && this.lifecycleData.createSim) {
      this.log.debug(`Deleting simulator created for this run (udid: '${simulatorDevice.udid}')`);
      await shutdownSimulator.bind(this)();
      await simulatorDevice.delete();
    }

    const shouldResetLocationService = this.isRealDevice() && !!this.opts.resetLocationService;
    if (shouldResetLocationService) {
      try {
        await this.mobileResetLocationService();
      } catch (err) {
        this.log.warn(`Cannot reset the location service: ${(err as Error).message}`);
      }
    }
  }

  private clearSessionState(): void {
    if (this.mjpegStream) {
      this.log.info('Closing MJPEG stream');
      this.mjpegStream.stop();
    }

    this.resetProperties();

    this._remoteXPCFacade = null;
  }

  private async stopLogCapture(): Promise<void> {
    await Promise.all(
      Object.values(this.logs).map(async (logObj) => {
        try {
          await logObj?.stopCapture();
        } catch {}
        logObj?.removeAllListeners();
      }),
    );
    if (this._bidiServerLogListener) {
      this.log.unwrap().off('log', this._bidiServerLogListener);
    }
    this.logs = {} as DriverLogs;
  }

  override async executeCommand(cmd: string, ...args: any[]): Promise<any> {
    this.log.debug(`Executing command '${cmd}'`);

    // TODO: once this fix gets into base driver remove from here
    if (cmd === 'getStatus') {
      return await this.getStatus();
    }
    return await super.executeCommand(cmd, ...args);
  }

  override proxyActive(): boolean {
    return Boolean(this.jwpProxyActive);
  }

  /**
   * Returns the current session settings. Settings owned by WebDriverAgent are read
   * from WDA itself, so it stays the single source of truth for their values.
   */
  override async getSettings(): Promise<StringRecord> {
    const settings = await super.getSettings();
    if (!this.proxyActive()) {
      return settings;
    }
    try {
      const wdaSettings = (await this.proxyCommand('/appium/settings', 'GET')) as StringRecord;
      return {...settings, ...wdaSettings};
    } catch (err) {
      this.log.debug(`Cannot retrieve WebDriverAgent settings: ${(err as Error).message}`);
      return settings;
    }
  }

  override getProxyAvoidList(): RouteMatcher[] {
    if (this.isWebview()) {
      return NO_PROXY_WEB_LIST;
    }
    return NO_PROXY_NATIVE_LIST;
  }

  override canProxy(): boolean {
    return true;
  }

  /**
   * Sets the page load timeout, and also our own `pageLoadMs` and the active automation session
   * (if any), neither of which the base implementation knows about.
   *
   * @param ms - Timeout in milliseconds, or `null` for no limit
   */
  override setPageLoadTimeout(ms: TimeoutValue): void {
    super.setPageLoadTimeout(ms);
    this.pageLoadMs = limitTimeoutMs(ms);
    if (this._remote) {
      this.remote.pageLoadMs = this.pageLoadMs;
    }
    this.syncAutomationSessionTimeout('pageLoadTimeoutMs', this.pageLoadMs);
  }

  /**
   * Sets the script timeout, and also the active automation session (if any).
   *
   * @param ms - Timeout in milliseconds, or `null` for no limit
   */
  override setScriptTimeout(ms: TimeoutValue): void {
    super.setScriptTimeout(ms);
    this.syncAutomationSessionTimeout(
      'scriptTimeoutMs',
      getScriptTimeoutMs(this.scriptTimeoutMs, this.opts.webviewAtomWaitTimeout),
    );
  }

  /**
   * Sets the implicit wait timeout, and also the active automation session (if any): its implicit
   * wait defaults to `0` independently of the rest of the driver.
   *
   * @param ms - Timeout in milliseconds, or `null` for no limit
   */
  override setImplicitWait(ms: TimeoutValue): void {
    super.setImplicitWait(ms);
    // the automation session needs a number: null (no limit in BaseDriver) gives 0
    this.syncAutomationSessionTimeout('implicitWaitTimeoutMs', ms ?? 0);
  }

  override validateLocatorStrategy(strategy: string): void {
    super.validateLocatorStrategy(strategy, this.isWebContext());
  }

  override validateDesiredCaps(caps: any): caps is DriverCaps<XCUITestDriverConstraints> {
    if (!super.validateDesiredCaps(caps)) {
      return false;
    }

    // make sure that the capabilities have one of `app` or `bundleId`
    if (String(caps.browserName).toLowerCase() !== 'safari' && !caps.app && !caps.bundleId) {
      this.log.info(
        'The desired capabilities include neither an app nor a bundleId. ' +
          'WebDriverAgent will be started without the default app',
      );
    }

    if (!util.coerceVersion(String(caps.platformVersion), false)) {
      this.log.warn(
        `'platformVersion' capability ('${caps.platformVersion}') is not a valid version number. ` +
          `Consider fixing it or be ready to experience an inconsistent driver behavior.`,
      );
    }

    const verifyProcessArgument = (processArguments: {args: string[]; env: Record<string, string>}) => {
      const {args, env} = processArguments;
      if (args != null && !Array.isArray(args)) {
        throw this.log.errorWithException('processArguments.args must be an array of strings');
      }
      if (env != null && !isPlainObject(env)) {
        throw this.log.errorWithException('processArguments.env must be an object <key,value> pair {a:b, c:d}');
      }
    };

    // `processArguments` should be JSON string or an object with arguments and/ environment details
    if (caps.processArguments) {
      if (typeof caps.processArguments === 'string') {
        try {
          // try to parse the string as JSON
          caps.processArguments = JSON.parse(caps.processArguments as string);
          verifyProcessArgument(caps.processArguments as {args: string[]; env: Record<string, string>});
        } catch (err) {
          throw this.log.errorWithException(
            `processArguments must be a JSON format or an object with format {args : [], env : {a:b, c:d}}. ` +
              `Both environment and argument can be null. Error: ${String(err)}`,
          );
        }
      } else if (isPlainObject(caps.processArguments)) {
        verifyProcessArgument(caps.processArguments as {args: string[]; env: Record<string, string>});
      } else {
        throw this.log.errorWithException(
          `'processArguments must be an object, or a string JSON object with format {args : [], env : {a:b, c:d}}. ` +
            `Both environment and argument can be null.`,
        );
      }
    }

    // there is no point in having `keychainPath` without `keychainPassword`
    if ((caps.keychainPath && !caps.keychainPassword) || (!caps.keychainPath && caps.keychainPassword)) {
      throw this.log.errorWithException(
        `If 'keychainPath' is set, 'keychainPassword' must also be set (and vice versa).`,
      );
    }

    // `resetOnSessionStartOnly` should be set to true by default
    this.opts.resetOnSessionStartOnly =
      !util.hasValue(this.opts.resetOnSessionStartOnly) || this.opts.resetOnSessionStartOnly;
    this.opts.useNewWDA = util.hasValue(this.opts.useNewWDA) ? this.opts.useNewWDA : false;

    if (caps.commandTimeouts) {
      caps.commandTimeouts = normalizeCommandTimeouts(caps.commandTimeouts as string | number | Record<string, number>);
    }

    if (typeof caps.webDriverAgentUrl === 'string') {
      try {
        new URL(caps.webDriverAgentUrl);
      } catch {
        throw this.log.errorWithException(
          `'webDriverAgentUrl' capability is expected to contain a valid WebDriverAgent server URL. ` +
            `'${caps.webDriverAgentUrl}' is given instead`,
        );
      }
    }

    if (caps.browserName) {
      if (caps.bundleId) {
        throw this.log.errorWithException(`'browserName' cannot be set together with 'bundleId' capability`);
      }
      // warn if the capabilities have both `app` and `browser, although this
      // is common with selenium grid
      if (caps.app) {
        this.log.warn(`The capabilities should generally not include both an 'app' and a 'browserName'`);
      }
    }

    if (caps.permissions) {
      try {
        for (const [bundleId, perms] of Object.entries(JSON.parse(caps.permissions))) {
          if (typeof bundleId !== 'string') {
            throw new Error(`'${JSON.stringify(bundleId)}' must be a string`);
          }
          if (!isPlainObject(perms)) {
            throw new Error(`'${JSON.stringify(perms)}' must be a JSON object`);
          }
        }
      } catch (e) {
        throw this.log.errorWithException(
          `'${caps.permissions}' is expected to be a valid object with format ` +
            `{"<bundleId1>": {"<serviceName1>": "<serviceStatus1>", ...}, ...}. Original error: ${(e as Error).message}`,
        );
      }
    }

    if (caps.platformVersion && !util.coerceVersion(caps.platformVersion, false)) {
      throw this.log.errorWithException(
        `'platformVersion' must be a valid version number. ` + `'${caps.platformVersion}' is given instead.`,
      );
    }

    if (caps.otherApps != null) {
      parseOtherApps(this, caps.otherApps);
    }

    // additionalWebviewBundleIds is an array, JSON array, or string
    if (caps.additionalWebviewBundleIds) {
      caps.additionalWebviewBundleIds = this.helpers.parseCapsArray(
        caps.additionalWebviewBundleIds as string | string[],
      );
    }

    // ignoredWebviewBundleIds is an array, JSON array, or string
    if (caps.ignoredWebviewBundleIds) {
      caps.ignoredWebviewBundleIds = this.helpers.parseCapsArray(caps.ignoredWebviewBundleIds as string | string[]);
    }

    // finally, return true since the superclass check passed, as did this
    return true;
  }

  // Utility methods
  isSafari(): boolean {
    return !!this.safari;
  }

  isRealDevice(): boolean {
    return 'devicectl' in (this.device ?? {});
  }

  isSimulator(): boolean {
    return this.device instanceof BaseSimulator;
  }

  override async getStatus(): Promise<Record<string, any>> {
    const status: Record<string, any> = {
      ready: true,
      message: 'The driver is ready to accept new connections',
      build: await getDriverInfo(),
    };
    if (this.cachedWdaStatus) {
      status.wda = this.cachedWdaStatus;
    }
    return status;
  }

  _getCommandTimeout(cmdName?: string): number | undefined {
    if (this.opts.commandTimeouts) {
      if (cmdName && Object.hasOwn(this.opts.commandTimeouts, cmdName)) {
        return (this.opts.commandTimeouts as Record<string, number>)[cmdName];
      }
      return (this.opts.commandTimeouts as Record<string, number>)[DEFAULT_TIMEOUT_KEY];
    }
  }

  private isXcodebuildNeeded(): boolean {
    return isWdaXcodebuildNeeded(this.opts);
  }

  // Core driver methods
  private async onSettingsUpdate(key: string, value: any): Promise<any> {
    if (key === 'webActionsCoordinateSystem') {
      if (value !== 'legacy' && value !== 'web') {
        throw new errors.InvalidArgumentError("webActionsCoordinateSystem must be either 'legacy' or 'web'");
      }
      return;
    }

    if (key === 'webInspectorSettings') {
      try {
        validateWebInspectorPageSettings(value);
      } catch (err) {
        if (err instanceof TypeError) {
          throw new errors.InvalidArgumentError(err.message, err);
        }
        throw err;
      }
      // Future debugger instances receive the saved setting in getNewRemoteDebugger.
      // Keep device/transport failures separate from local validation errors.
      await this._remote?.setWebInspectorPageSettings(value);
      return;
    }

    // skip sending the update request to the WDA nor saving it in opts
    // to not spend unnecessary time.
    if (['pageSourceExcludedAttributes'].includes(key)) {
      return;
    }

    if (key !== 'nativeWebTap' && key !== 'nativeWebTapStrict') {
      const result = await this.proxyCommand('/appium/settings', 'POST', {
        settings: {[key]: value},
      });
      // WDA settings may change the active application, display or element binding.
      delete this._webviewCalibrationCache?.webviewId;
      if (key === 'currentDisplayId') {
        this._hasUpdatedDisplaySelection = true;
      }
      return result;
    }
    this.opts[key] = !!value;
  }

  private mergeCliArgsToOpts(): boolean {
    let didMerge = false;
    // this.cliArgs should never include anything we do not expect.
    for (const [key, value] of Object.entries(this.cliArgs ?? {})) {
      if (Object.hasOwn(this.opts, key)) {
        this.log.info(
          `CLI arg '${key}' with value '${value}' overwrites value '${(this.opts as Record<string, any>)[key]}' sent in via caps)`,
        );
        didMerge = true;
      }
      (this.opts as Record<string, any>)[key] = value;
    }
    return didMerge;
  }

  private getDefaultUrl(): string {
    // Setting this to some external URL slows down the session init
    return `${this.getWdaLocalhostRoot()}/health`;
  }

  private async start(): Promise<void> {
    await this.preparePlatformEnvironment();
    await this.configureAUT();
    await this.runReset();
    this.setupWda();
    await this.setupDevice();
    await this.installAppUnderTest();
    await this.finalizeSessionStartup();
  }

  private async resolveTargetDevice(): Promise<void> {
    this.opts.noReset = !!this.opts.noReset;
    this.opts.fullReset = !!this.opts.fullReset;
    printUser();
    this._iosSdkVersion = null; // For WDA and xcodebuild
    assertWdaHostSessionCapsSupported(this.opts);
    const {device, udid, realDevice} = await this.determineDevice();
    this.log.info(`Determining device to run tests on: udid: '${udid}', real device: ${realDevice}`);
    this._device = device;
    this.opts.udid = udid;

    if (realDevice && isWatchOs(this.opts.platformName)) {
      throw new Error(
        'Real watchOS device testing is not supported; watchOS is only available via the Simulator. ' +
          'Make sure the requested deviceName/platformVersion match an existing watchOS Simulator.',
      );
    }

    if (this.opts.simulatorDevicesSetPath) {
      if (realDevice) {
        this.log.info(`The 'simulatorDevicesSetPath' capability is only supported for Simulator devices`);
      } else {
        this.log.info(`Setting simulator devices set path to '${this.opts.simulatorDevicesSetPath}'`);
        (this.device as Simulator).devicesSetPath = this.opts.simulatorDevicesSetPath;
      }
    }
  }

  private async preparePlatformEnvironment(): Promise<void> {
    if (!this.opts.platformVersion) {
      throw new Error('Could not determine platformVersion for the selected device');
    }
    const normalizedVersion = normalizePlatformVersion(this.opts.platformVersion);
    if (this.opts.platformVersion !== normalizedVersion) {
      this.log.info(
        `Normalized platformVersion capability value '${this.opts.platformVersion}' to '${normalizedVersion}'`,
      );
      this.opts.platformVersion = normalizedVersion;
    }
    this.caps.platformVersion = this.opts.platformVersion;

    if (this.isRealDevice()) {
      (this.device as RealDevice).attachRemoteXPCFacade(this.getOrCreateRemoteXPCFacade());
    }

    assertWdaHostPlatformSupported(this);

    if (isEmpty(this.xcodeVersion) && (this.isXcodebuildNeeded() || this.isSimulator())) {
      // no `webDriverAgentUrl`, or on a simulator, so we need an Xcode version
      this.xcodeVersion = await getAndCheckXcodeVersion();
    }
    this.logEvent('xcodeDetailsRetrieved');
  }

  private async configureAUT(): Promise<void> {
    if (String(this.opts.browserName).toLowerCase() === 'safari') {
      this.log.info('Safari test requested');
      this.safari = true;
      this.opts.app = undefined;
      this.opts.processArguments = this.opts.processArguments || {};
      applySafariStartupArgs.bind(this)();
      this.opts.bundleId = SAFARI_BUNDLE_ID;
      this._currentUrl = this.opts.safariInitialUrl || this.getDefaultUrl();
    } else if (this.opts.app || this.opts.bundleId) {
      await this.configureApp();
    }
    this.logEvent('appConfigured');

    // fail very early if the app doesn't actually exist
    // or if bundle id doesn't point to an installed app
    if (this.opts.app) {
      await checkAppPresent(this.opts.app);

      if (!this.opts.bundleId) {
        this.opts.bundleId = await this.appInfosCache.extractBundleId(this.opts.app);
      }
    }
  }

  private setupWda(): void {
    this._wda = new WebDriverAgent(
      {
        ...this.opts,
        device: this.device,
        realDevice: this.isRealDevice(),
        iosSdkVersion: this._iosSdkVersion ?? undefined,
        reqBasePath: this.basePath,
        hostOps: createWdaHostOps(this),
      } as WebDriverAgentArgs,
      // appium-webdriveragent still resolves AppiumLogger from a pre-Appium4 @appium/types
      // copy; structurally compatible at runtime, just not nominally typed yet.
      this.log as any,
    );
    // Derived data path retrieval is an expensive operation
    // We could start that now in background and get the cached result
    // whenever it is needed
    void (async () => {
      try {
        await getDerivedDataPath(this.wda);
      } catch (e) {
        this.log.debug(e);
      }
    })();
  }

  private async setupDevice(): Promise<void> {
    const memoizedLogInfo = memoize(() => {
      this.log.info(
        "'skipLogCapture' is set. Skipping starting logs such as crash, system, safari console and safari network.",
      );
    });
    const startLogCapture = async () => {
      if (this.opts.skipLogCapture) {
        memoizedLogInfo();
        return false;
      }

      const result = await this.startLogCapture();
      if (result) {
        this.logEvent('logCaptureStarted');
      }
      return result;
    };
    const isLogCaptureStarted = await startLogCapture();

    this.log.info(`Setting up ${this.isRealDevice() ? 'real device' : 'simulator'}`);

    if (this.isSimulator()) {
      await this.initSimulator();
      if (!isLogCaptureStarted) {
        // Retry log capture if Simulator was not running before
        await startLogCapture();
      }
    } else if (this.opts.customSSLCert) {
      await certificateCommands.installCustomSslCertFromCapability.bind(this)();
      this.logEvent('customCertInstalled');
    }
  }

  private async installAppUnderTest(): Promise<void> {
    await installAUT(this);

    // if we only have bundle identifier and no app, fail if it is not already installed
    if (
      !this.opts.app &&
      this.opts.bundleId &&
      !this.isSafari() &&
      !(await this.device.isAppInstalled(this.opts.bundleId))
    ) {
      throw this.log.errorWithException(`App with bundle identifier '${this.opts.bundleId}' unknown`);
    }

    if (this.isSimulator()) {
      if (this.opts.permissions) {
        this.log.debug('Setting the requested permissions before WDA is started');
        for (const [bundleId, permissionsMapping] of Object.entries(JSON.parse(this.opts.permissions as string))) {
          await (this.device as Simulator).setPermissions(bundleId, permissionsMapping as StringRecord);
        }
      }
    }
  }

  private async finalizeSessionStartup(): Promise<void> {
    await this.startWda();

    if (typeof this.opts.orientation === 'string') {
      await this.setInitialOrientation(this.opts.orientation);
      this.logEvent('orientationSet');
    }

    if (this.isSafari() || this.opts.autoWebview) {
      await this.activateRecentWebview();
    } else {
      // We want to always setup the initial context value upon session startup
      await notifyBiDiContextChange.bind(this)();
    }
    if (this.isSafari()) {
      if (shouldSetInitialSafariUrl(this.opts)) {
        this.log.info(`About to set the initial Safari URL to '${this.getCurrentUrl()}'`);
        if (this.opts.safariInitialUrl == null && this.opts.initialDeeplinkUrl == null) {
          this.log.info(`Use the 'safariInitialUrl' capability to customize it`);
        }
        await this.setUrl(this.getCurrentUrl() || this.getDefaultUrl());
      } else {
        const currentUrl = await this.getUrl();
        this.log.info(`Current URL: ${currentUrl}`);
        this.setCurrentUrl(currentUrl);
      }
    }
  }

  private async setupSessionSettings(): Promise<void> {
    // ensure we track nativeWebTap capability as a setting as well
    if (Object.hasOwn(this.opts, 'nativeWebTap')) {
      await this.updateSettings({nativeWebTap: this.opts.nativeWebTap});
    }
    // ensure we track nativeWebTapStrict capability as a setting as well
    if (Object.hasOwn(this.opts, 'nativeWebTapStrict')) {
      await this.updateSettings({nativeWebTapStrict: this.opts.nativeWebTapStrict});
    }
    // ensure we track useJSONSource capability as a setting as well
    if (Object.hasOwn(this.opts, 'useJSONSource')) {
      await this.updateSettings({useJSONSource: this.opts.useJSONSource});
    }

    const wdaSettings: StringRecord = {};
    if ('elementResponseAttributes' in this.opts && typeof this.opts.elementResponseAttributes === 'string') {
      wdaSettings.elementResponseAttributes = this.opts.elementResponseAttributes;
    }
    if ('shouldUseCompactResponses' in this.opts && typeof this.opts.shouldUseCompactResponses === 'boolean') {
      wdaSettings.shouldUseCompactResponses = this.opts.shouldUseCompactResponses;
    }
    if ('mjpegServerScreenshotQuality' in this.opts && typeof this.opts.mjpegServerScreenshotQuality === 'number') {
      wdaSettings.mjpegServerScreenshotQuality = this.opts.mjpegServerScreenshotQuality;
    }
    if ('mjpegServerFramerate' in this.opts && typeof this.opts.mjpegServerFramerate === 'number') {
      wdaSettings.mjpegServerFramerate = this.opts.mjpegServerFramerate;
    }
    if (Object.hasOwn(this.opts, 'screenshotQuality')) {
      this.log.info(`Setting the quality of phone screenshot: '${this.opts.screenshotQuality}'`);
      wdaSettings.screenshotQuality = this.opts.screenshotQuality;
    }
    await this.updateSettings(wdaSettings);
  }

  private async runReset(enforceSimulatorShutdown = false): Promise<void> {
    this.logEvent('resetStarted');
    if (this.isRealDevice()) {
      await runRealDeviceReset.bind(this)();
    } else {
      await runSimulatorReset.bind(this)(enforceSimulatorShutdown);
    }
    this.logEvent('resetComplete');
  }

  private async stop(): Promise<void> {
    this.jwpProxyActive = false;
    this.proxyReqRes = null;

    try {
      await this.stopWda();
    } finally {
      await this.deviceConnectionsFactory.releaseConnection(this.opts.udid);
    }
  }

  private async configureApp(): Promise<void> {
    // the app name is a bundleId assign it to the bundleId property
    if (!this.opts.bundleId && this.helpers.isPackageOrBundle(this.opts.app ?? '')) {
      this.opts.bundleId = this.opts.app;
      this.opts.app = '';
    }
    // we have a bundle ID, but no app, or app is also a bundle
    if (
      this.opts.bundleId &&
      this.helpers.isPackageOrBundle(this.opts.bundleId) &&
      (this.opts.app === '' || this.helpers.isPackageOrBundle(this.opts.app ?? ''))
    ) {
      this.log.debug('App is an iOS bundle, will attempt to run as pre-existing');
      return;
    }

    // check for supported build-in apps
    switch (String(this.opts.app).toLowerCase()) {
      case 'settings':
        this.opts.bundleId = 'com.apple.Preferences';
        this.opts.app = undefined;
        return;
      case 'calendar':
        this.opts.bundleId = 'com.apple.mobilecal';
        this.opts.app = undefined;
        return;
    }

    this.opts.app = await this.helpers.configureApp(
      this.opts.app as string,
      {
        onPostProcess: onPostConfigureApp.bind(this),
        onDownload: onDownloadApp.bind(this),
        supportedExtensions: SUPPORTED_EXTENSIONS,
      } as any,
    );
  }

  private async determineDevice(): Promise<DeviceDiscoveryResult> {
    const result = await new DeviceDiscovery({
      driverOpts: this.opts,
      log: this.log,
      detectUdid: async () => await detectUdid.bind(this)(),
      getExistingSimulator: async (opts) => await getExistingSimulator.call(this, opts),
      createSimulator: async (opts) => {
        const sim = await createSimulator.call(this, opts);
        this.log.info(`Created simulator with udid '${sim.udid}'.`);
        return sim;
      },
    }).determine();

    this.lifecycleData.createSim = result.createdSimulator;
    this._iosSdkVersion = result.iosSdkVersion;
    this.opts.platformVersion = result.platformVersion;
    return result;
  }

  private async setInitialOrientation(orientation: string): Promise<void> {
    const dstOrientation = String(orientation).toUpperCase();
    if (!SUPPORTED_ORIENATIONS.includes(dstOrientation)) {
      this.log.debug(
        `The initial orientation value '${orientation}' is unknown. ` +
          `Only ${JSON.stringify(SUPPORTED_ORIENATIONS)} are supported.`,
      );
      return;
    }

    this.log.debug(`Setting initial orientation to '${dstOrientation}'`);
    try {
      await this.proxyCommand('/orientation', 'POST', {orientation: dstOrientation});
    } catch (err) {
      this.log.warn(`Setting initial orientation failed with: ${(err as Error).message}`);
    }
  }

  private resetProperties(): void {
    this._hasUpdatedDisplaySelection = false;
    this._hasWarnedAboutLegacyUiaXpath = false;
    this.opts = this.opts || {};
    this._wda = null;
    this.jwpProxyActive = false;
    this.proxyReqRes = null;
    this.safari = false;
    this._webContextGeneration++;
    this._webviewCalibrationCache = null;
    this._supportsElementAttributes = undefined;
    this._supportsMultiElementAttributes = undefined;
    this.cachedWdaStatus = null;

    this.curWebFrames = [];
    this._currentUrl = null;
    this.curContext = null;
    this._lastWebviewContext = null;
    this.xcodeVersion = undefined;
    this.contexts = [];
    this.landscapeWebCoordsOffset = 0;
    this._remote = null;
    this._conditionInducer = null;
    // Go through the setters so BaseDriver's own scriptTimeoutMs/pageLoadTimeoutMs/implicitWaitMs
    // (what GET /timeouts reports) start out in sync with our pageLoadMs default.
    this.setImplicitWait(0);
    this.setPageLoadTimeout(6000);
    // unset: webviewAtomWaitTimeout limits scripts
    this.setScriptTimeout(null);

    this._waitingAtoms = {
      count: 0,
      alertNotifier: new EventEmitter(),
      alertMonitor: undefined,
      alertMonitorAbortController: undefined,
    };
  }

  /** Keeps an already-started automation session's timeout in sync with the driver's own. */
  private syncAutomationSessionTimeout(
    field: 'pageLoadTimeoutMs' | 'scriptTimeoutMs' | 'implicitWaitTimeoutMs',
    ms: number,
  ): void {
    if (this._remote?.automationSession?.isStarted) {
      this._remote.automationSession[field] = ms;
    }
  }

  private getOrCreateRemoteXPCFacade(): RemoteXPCFacade {
    const udid = this.opts.udid;
    if (!udid) {
      throw new Error('Cannot access RemoteXPC session state before device UDID is set');
    }
    if (!this._remoteXPCFacade || this._remoteXPCFacade.udid !== udid) {
      this._remoteXPCFacade = new RemoteXPCFacade(udid, this.opts.platformVersion, this.log);
    }
    return this._remoteXPCFacade;
  }
}

Object.assign(XCUITestDriver.prototype, {
  // active-app-info
  mobileGetActiveAppInfo: activeAppInfoCommands.mobileGetActiveAppInfo,

  // alert
  getAlertText: alertCommands.getAlertText,
  setAlertText: alertCommands.setAlertText,
  postAcceptAlert: alertCommands.postAcceptAlert,
  postDismissAlert: alertCommands.postDismissAlert,
  getAlertButtons: alertCommands.getAlertButtons,
  mobileHandleAlert: alertCommands.mobileHandleAlert,

  // app-management
  mobileInstallApp: appManagementCommands.mobileInstallApp,
  mobileIsAppInstalled: appManagementCommands.mobileIsAppInstalled,
  mobileRemoveApp: appManagementCommands.mobileRemoveApp,
  mobileLaunchApp: appManagementCommands.mobileLaunchApp,
  mobileTerminateApp: appManagementCommands.mobileTerminateApp,
  mobileActivateApp: appManagementCommands.mobileActivateApp,
  mobileKillApp: appManagementCommands.mobileKillApp,
  mobileQueryAppState: appManagementCommands.mobileQueryAppState,
  installApp: appManagementCommands.installApp,
  activateApp: appManagementCommands.activateApp,
  isAppInstalled: appManagementCommands.isAppInstalled,
  terminateApp: appManagementCommands.terminateApp,
  queryAppState: appManagementCommands.queryAppState,
  mobileListApps: appManagementCommands.mobileListApps,
  mobileClearApp: appManagementCommands.mobileClearApp,
  background: appManagementCommands.background,

  // appearance
  mobileSetAppearance: appearanceCommands.mobileSetAppearance,
  mobileGetAppearance: appearanceCommands.mobileGetAppearance,

  // increase-contrast
  mobileSetIncreaseContrast: increaseContrastCommands.mobileSetIncreaseContrast,
  mobileGetIncreaseContrast: increaseContrastCommands.mobileGetIncreaseContrast,

  // content-size
  mobileSetContentSize: contentSizeCommands.mobileSetContentSize,
  mobileGetContentSize: contentSizeCommands.mobileGetContentSize,

  // audit
  mobilePerformAccessibilityAudit: auditCommands.mobilePerformAccessibilityAudit,

  // automation-session
  mobileStartAutomationSession: automationSessionCommands.mobileStartAutomationSession,
  mobileStopAutomationSession: automationSessionCommands.mobileStopAutomationSession,

  // battery
  mobileGetBatteryInfo: batteryCommands.mobileGetBatteryInfo,

  // biometric
  mobileEnrollBiometric: biometricCommands.mobileEnrollBiometric,
  mobileSendBiometricMatch: biometricCommands.mobileSendBiometricMatch,
  mobileIsBiometricEnrolled: biometricCommands.mobileIsBiometricEnrolled,

  // certificate
  mobileInstallCertificate: certificateCommands.mobileInstallCertificate,
  mobileListCertificates: certificateCommands.mobileListCertificates,
  mobileRemoveCertificate: certificateCommands.mobileRemoveCertificate,

  // clipboard
  setClipboard: clipboardCommands.setClipboard,
  getClipboard: clipboardCommands.getClipboard,

  // condition
  listConditionInducers: conditionCommands.listConditionInducers,
  enableConditionInducer: conditionCommands.enableConditionInducer,
  disableConditionInducer: conditionCommands.disableConditionInducer,

  // context
  getContexts: contextCommands.getContexts,
  getCurrentContext: contextCommands.getCurrentContext,
  setContext: contextCommands.setContext,
  activateRecentWebview: contextCommands.activateRecentWebview,
  connectToRemoteDebugger: contextCommands.connectToRemoteDebugger,
  getContextsAndViews: contextCommands.getContextsAndViews,
  listWebFrames: contextCommands.listWebFrames,
  mobileGetContexts: contextCommands.mobileGetContexts,
  onPageChange: contextCommands.onPageChange,
  getCurrentUrl: contextCommands.getCurrentUrl,
  getNewRemoteDebugger: contextCommands.getNewRemoteDebugger,
  getRecentWebviewContextId: contextCommands.getRecentWebviewContextId,
  isWebContext: contextCommands.isWebContext,
  isWebview: contextCommands.isWebview,
  setCurrentUrl: contextCommands.setCurrentUrl,
  stopRemote: contextCommands.stopRemote,

  // device-info
  mobileGetDeviceInfo: deviceInfoCommands.mobileGetDeviceInfo,

  // element
  active: elementCommands.active,
  elementDisplayed: elementCommands.elementDisplayed,
  elementEnabled: elementCommands.elementEnabled,
  elementSelected: elementCommands.elementSelected,
  getName: elementCommands.getName,
  getNativeAttribute: elementCommands.getNativeAttribute,
  getAttribute: elementCommands.getAttribute,
  getProperty: elementCommands.getProperty,
  getText: elementCommands.getText,
  getElementRect: elementCommands.getElementRect,
  getLocation: elementCommands.getLocation,
  getLocationInView: elementCommands.getLocationInView,
  getSize: elementCommands.getSize,
  setValueImmediate: elementCommands.setValueImmediate,
  setValue: elementCommands.setValue,
  setValueWithWebAtom: elementCommands.setValueWithWebAtom,
  keys: elementCommands.keys,
  clear: elementCommands.clear,
  getContentSize: elementCommands.getContentSize,
  getNativeRect: elementCommands.getNativeRect,

  // execute
  execute: executeCommands.execute,
  executeAsync: executeCommands.executeAsync,

  // simctl
  mobileSimctl: simctlCommands.mobileSimctl,

  // simulator
  initSimulator: simulatorCommands.initSimulator,
  startSim: simulatorCommands.startSim,

  // file-movement
  pushFile: fileMovementCommands.pushFile,
  mobilePushFile: fileMovementCommands.mobilePushFile,
  pullFile: fileMovementCommands.pullFile,
  mobilePullFile: fileMovementCommands.mobilePullFile,
  mobileDeleteFolder: fileMovementCommands.mobileDeleteFolder,
  mobileDeleteFile: fileMovementCommands.mobileDeleteFile,
  pullFolder: fileMovementCommands.pullFolder,
  mobilePullFolder: fileMovementCommands.mobilePullFolder,

  // memory
  mobileSendMemoryWarning: memoryCommands.mobileSendMemoryWarning,

  // find
  findElOrEls: findCommands.findElOrEls,
  findNativeElementOrElements: findCommands.findNativeElementOrElements,
  doNativeFind: findCommands.doNativeFind,
  getFirstVisibleChild: findCommands.getFirstVisibleChild,

  // general
  touchId: generalCommands.touchId,
  toggleEnrollTouchId: generalCommands.toggleEnrollTouchId,
  getDeviceTime: generalCommands.getDeviceTime,
  mobileGetDeviceTime: generalCommands.mobileGetDeviceTime,
  removeApp: generalCommands.removeApp,
  setUrl: generalCommands.setUrl,
  mobilePressButton: generalCommands.mobilePressButton,
  mobileGetPressableButtons: generalCommands.mobileGetPressableButtons,
  mobileSiriCommand: generalCommands.mobileSiriCommand,

  // app-strings
  getStrings: appStringsCommands.getStrings,

  // display
  getViewportRect: displayCommands.getViewportRect,
  getScreenInfo: displayCommands.getScreenInfo,
  mobileListDisplays: displayCommands.mobileListDisplays,
  getStatusBarHeight: displayCommands.getStatusBarHeight,
  getDevicePixelRatio: displayCommands.getDevicePixelRatio,
  mobileSetSimulatedHingeAngle: displayCommands.mobileSetSimulatedHingeAngle,
  mobileGetSimulatedHingeAngle: displayCommands.mobileGetSimulatedHingeAngle,

  // geolocation
  mobileGetSimulatedLocation: geolocationCommands.mobileGetSimulatedLocation,
  mobileSetSimulatedLocation: geolocationCommands.mobileSetSimulatedLocation,
  mobileResetSimulatedLocation: geolocationCommands.mobileResetSimulatedLocation,

  // voiceover
  mobileEnableVoiceOver: voiceOverCommands.mobileEnableVoiceOver,
  mobileDisableVoiceOver: voiceOverCommands.mobileDisableVoiceOver,
  mobileIsVoiceOverEnabled: voiceOverCommands.mobileIsVoiceOverEnabled,
  mobileVoiceOverMove: voiceOverCommands.mobileVoiceOverMove,
  mobileVoiceOverCurrentSpeech: voiceOverCommands.mobileVoiceOverCurrentSpeech,

  // watch
  mobileRotateDigitalCrown: watchCommands.mobileRotateDigitalCrown,
  mobilePerformHandGesture: watchCommands.mobilePerformHandGesture,

  // gesture
  mobileShake: gestureCommands.mobileShake,
  click: gestureCommands.click,
  releaseActions: gestureCommands.releaseActions,
  performActions: gestureCommands.performActions,
  nativeClick: gestureCommands.nativeClick,
  mobileScrollToElement: gestureCommands.mobileScrollToElement,
  mobileScroll: gestureCommands.mobileScroll,
  mobileSwipe: gestureCommands.mobileSwipe,
  mobilePinch: gestureCommands.mobilePinch,
  mobileDoubleTap: gestureCommands.mobileDoubleTap,
  mobileTwoFingerTap: gestureCommands.mobileTwoFingerTap,
  mobileTouchAndHold: gestureCommands.mobileTouchAndHold,
  mobileTap: gestureCommands.mobileTap,
  mobileDragFromToForDuration: gestureCommands.mobileDragFromToForDuration,
  mobileDragFromToWithVelocity: gestureCommands.mobileDragFromToWithVelocity,
  mobileTapWithNumberOfTaps: gestureCommands.mobileTapWithNumberOfTaps,
  mobileForcePress: gestureCommands.mobileForcePress,
  mobileSelectPickerWheelValue: gestureCommands.mobileSelectPickerWheelValue,
  mobileRotateElement: gestureCommands.mobileRotateElement,

  // iohid
  mobilePerformIoHidEvent: iohidCommands.mobilePerformIoHidEvent,
  mobilePerformIndigoHidEvent: iohidCommands.mobilePerformIndigoHidEvent,

  // keychains
  mobileClearKeychains: keychainsCommands.mobileClearKeychains,

  // keyboard
  hideKeyboard: keyboardCommands.hideKeyboard,
  mobileHideKeyboard: keyboardCommands.mobileHideKeyboard,
  isKeyboardShown: keyboardCommands.isKeyboardShown,
  mobileKeys: keyboardCommands.mobileKeys,

  // localization
  mobileConfigureLocalization: localizationCommands.mobileConfigureLocalization,

  // location
  getGeoLocation: locationCommands.getGeoLocation,
  setGeoLocation: locationCommands.setGeoLocation,
  mobileResetLocationService: locationCommands.mobileResetLocationService,

  // lock
  lock: lockCommands.lock,
  unlock: lockCommands.unlock,
  isLocked: lockCommands.isLocked,

  // log
  extractLogs: logCommands.extractLogs,
  startLogCapture: logCommands.startLogCapture,
  mobileStartLogsBroadcast: logCommands.mobileStartLogsBroadcast,
  mobileStopLogsBroadcast: logCommands.mobileStopLogsBroadcast,

  // navigation
  back: navigationCommands.back,
  forward: navigationCommands.forward,
  nativeBack: navigationCommands.nativeBack,
  mobileDeepLink: navigationCommands.mobileDeepLink,

  // notifications
  mobilePushNotification: notificationsCommands.mobilePushNotification,
  mobileExpectNotification: notificationsCommands.mobileExpectNotification,

  // pasteboard
  mobileSetPasteboard: pasteboardCommands.mobileSetPasteboard,
  mobileGetPasteboard: pasteboardCommands.mobileGetPasteboard,

  // media-stream
  mobileStartMediaStream: mediaStreamCommands.mobileStartMediaStream,
  mobileStopMediaStream: mediaStreamCommands.mobileStopMediaStream,
  mobileGetMediaStreamCapabilities: mediaStreamCommands.mobileGetMediaStreamCapabilities,

  // network-monitor
  mobileStartNetworkMonitor: networkMonitorCommands.mobileStartNetworkMonitor,
  mobileStopNetworkMonitor: networkMonitorCommands.mobileStopNetworkMonitor,

  // orientation
  getOrientation: orientationCommands.getOrientation,
  setOrientation: orientationCommands.setOrientation,
  getRotation: orientationCommands.getRotation,
  setRotation: orientationCommands.setRotation,

  // system-monitor
  mobileStartSystemMonitor: systemMonitorCommands.mobileStartSystemMonitor,
  mobileStopSystemMonitor: systemMonitorCommands.mobileStopSystemMonitor,

  // performance
  mobileStartPerfRecord: performanceCommands.mobileStartPerfRecord,
  mobileStopPerfRecord: performanceCommands.mobileStopPerfRecord,

  // permissions
  mobileResetPermission: permissionsCommands.mobileResetPermission,
  mobileGetPermission: permissionsCommands.mobileGetPermission,
  mobileSetPermissions: permissionsCommands.mobileSetPermissions,

  // proxy-helper
  proxyCommand: proxyHelperCommands.proxyCommand,

  // record-audio
  startAudioRecording: recordAudioCommands.startAudioRecording,
  stopAudioRecording: recordAudioCommands.stopAudioRecording,

  // recordscreen
  startRecordingScreen: recordScreenCommands.startRecordingScreen,
  stopRecordingScreen: recordScreenCommands.stopRecordingScreen,
  mobileStartScreenRecording: recordScreenCommands.mobileStartScreenRecording,
  mobileStopScreenRecording: recordScreenCommands.mobileStopScreenRecording,

  // screenshots
  getScreenshot: screenshotCommands.getScreenshot,
  getElementScreenshot: screenshotCommands.getElementScreenshot,
  getViewportScreenshot: screenshotCommands.getViewportScreenshot,

  // source
  getPageSource: sourceCommands.getPageSource,
  mobileGetSource: sourceCommands.mobileGetSource,

  // web
  setFrame: webCommands.setFrame,
  switchToParentFrame: webCommands.switchToParentFrame,
  getCssProperty: webCommands.getCssProperty,
  submit: webCommands.submit,
  refresh: webCommands.refresh,
  getUrl: webCommands.getUrl,
  title: webCommands.title,
  getCookies: webCommands.getCookies,
  setCookie: webCommands.setCookie,
  deleteCookie: webCommands.deleteCookie,
  deleteCookies: webCommands.deleteCookies,
  cacheWebElement: webCommands.cacheWebElement,
  cacheWebElements: webCommands.cacheWebElements,
  executeAtom: webCommands.executeAtom,
  getAtomsElement: webCommands.getAtomsElement,
  convertElementsForAtoms: webCommands.convertElementsForAtoms,
  getElementId: webCommands.getElementId,
  findWebElementOrElements: webCommands.findWebElementOrElements,
  checkForAlert: webCommands.checkForAlert,
  waitForAtom: webCommands.waitForAtom,
  mobileWebNav: webCommands.mobileWebNav,
  mobileUpdateSafariPreferences: webCommands.mobileUpdateSafariPreferences,

  // window
  setWindow: windowCommands.setWindow,
  getWindowHandle: windowCommands.getWindowHandle,
  getWindowHandles: windowCommands.getWindowHandles,
  getWindowSize: windowCommands.getWindowSize,
  getWindowRect: windowCommands.getWindowRect,
  setWindowRect: windowCommands.setWindowRect,
  maximizeWindow: windowCommands.maximizeWindow,
  minimizeWindow: windowCommands.minimizeWindow,
  fullScreenWindow: windowCommands.fullScreenWindow,
  closeWindow: windowCommands.closeWindow,

  // web-native-bridge
  clickWebCoords: webNativeBridgeCommands.clickWebCoords,
  nativeWebTap: webNativeBridgeCommands.nativeWebTap,
  translateWebCoords: webNativeBridgeCommands.translateWebCoords,
  translateMeasuredWebCoords: webNativeBridgeCommands.translateMeasuredWebCoords,
  translateMeasuredWebPoints: webNativeBridgeCommands.translateMeasuredWebPoints,
  mobileCalibrateWebToRealCoordinatesTranslation:
    webNativeBridgeCommands.mobileCalibrateWebToRealCoordinatesTranslation,

  // startup
  startWda: start,

  // stop
  stopWda: stop,

  // utils
  getWdaLocalhostRoot,

  // xctest
  mobileRunXCTest: xctestCommands.mobileRunXCTest,
  mobileInstallXCTestBundle: xctestCommands.mobileInstallXCTestBundle,
  mobileListXCTestBundles: xctestCommands.mobileListXCTestBundles,

  // xctest-record-screen
  mobileStartXctestScreenRecording: xctestRecordScreenCommands.mobileStartXctestScreenRecording,
  mobileGetXctestScreenRecordingInfo: xctestRecordScreenCommands.mobileGetXctestScreenRecordingInfo,
  mobileStopXctestScreenRecording: xctestRecordScreenCommands.mobileStopXctestScreenRecording,
});

export default XCUITestDriver;
