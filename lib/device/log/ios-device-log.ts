import type {AppiumLogger} from '@appium/types';
import type {SyslogService} from 'appium-ios-remotexpc';

import type {RemoteXPCFacade} from '../remote-xpc/index.js';
import {LineConsumingLog} from './line-consuming-log.js';

/** Delay before the first attempt to restart a lost capture. It doubles each time until a log line arrives. */
const MIN_RESTART_DELAY_MS = 1000;
const MAX_RESTART_DELAY_MS = 30000;

export interface IOSDeviceLogOpts {
  udid: string;
  showLogs?: boolean;
  log: AppiumLogger;
  remoteXPCFacade: RemoteXPCFacade;
}

export class IOSDeviceLog extends LineConsumingLog {
  private readonly udid: string;
  private readonly showLogs: boolean;
  private readonly remoteXPCFacade: RemoteXPCFacade;
  private syslogService: SyslogService | null = null;
  /** Changes with each start and stop, so that an outdated start can be recognized */
  private captureId = 0;
  private restartTimer?: NodeJS.Timeout;
  private restartDelayMs = MIN_RESTART_DELAY_MS;

  constructor(opts: IOSDeviceLogOpts) {
    super({log: opts.log});
    this.udid = opts.udid;
    this.showLogs = !!opts.showLogs;
    this.remoteXPCFacade = opts.remoteXPCFacade;
  }

  override get isCapturing(): boolean {
    return !!this.syslogService;
  }

  override async startCapture(): Promise<void> {
    if (this.isCapturing) {
      return;
    }

    const captureId = ++this.captureId;
    try {
      await this.remoteXPCFacade.requireService('syslog', async (Services, options) => {
        const {syslogService, serviceDescriptor} = await Services.startSyslogTextService(this.udid, options);
        if (this.captureId !== captureId) {
          throw new Error('The capture was stopped or restarted while it was starting');
        }
        this.syslogService = syslogService;
        syslogService.on('message', this.onLog.bind(this));
        syslogService.on('error', (err: Error) => {
          this.log.warn(`Syslog RemoteXPC error: ${err.message}`);
        });
        const start = () => syslogService.start(serviceDescriptor, {pid: -1, textMode: true});
        await start();
        syslogService.on('stop', () => {
          // stopCapture() clears the reference before it stops the service
          if (this.syslogService === syslogService) {
            this.scheduleRestart(syslogService, start);
          }
        });
      });
    } catch (err) {
      if (this.captureId === captureId) {
        await this.stopCapture();
      }
      throw err;
    }
    this.log.info('Starting RemoteXPC syslog capture');
  }

  override async stopCapture(): Promise<void> {
    this.captureId++;
    clearTimeout(this.restartTimer);
    const syslogService = this.syslogService;
    this.syslogService = null;
    try {
      await syslogService?.stop();
    } catch {}
  }

  /**
   * Restarts a capture whose connection was lost, for example because the device was reconnected or
   * its tunnel was recreated. Keeps trying until it succeeds or stopCapture() is called.
   */
  private scheduleRestart(syslogService: SyslogService, start: () => Promise<void>): void {
    this.restartTimer = setTimeout(async () => {
      try {
        await start();
        this.log.info('RemoteXPC syslog capture has been restarted');
      } catch (err) {
        if (this.syslogService !== syslogService) {
          return;
        }
        this.log.debug(`Cannot restart RemoteXPC syslog capture: ${(err as Error).message}`);
        this.scheduleRestart(syslogService, start);
      }
    }, this.restartDelayMs);
    this.restartDelayMs = Math.min(this.restartDelayMs * 2, MAX_RESTART_DELAY_MS);
  }

  private onLog(logLine: string): void {
    this.restartDelayMs = MIN_RESTART_DELAY_MS;
    this.broadcast(logLine);
    if (this.showLogs) {
      this.log.info(`[IOS_SYSLOG_ROW] ${logLine}`);
    }
  }
}

export default IOSDeviceLog;
