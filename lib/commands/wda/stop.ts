import type {XCUITestDriver} from '../../driver.js';
import {cleanup} from './cleanup.js';

declare module '../../driver.js' {
  interface XCUITestDriver {
    stopWda(...args: Parameters<typeof stop>): ReturnType<typeof stop>;
  }
}

/**
 * Stops the active WebDriverAgent session, optionally quits the WDA process, and cleans up system files.
 */
export async function stop(this: XCUITestDriver): Promise<void> {
  try {
    if (!this._wda?.fullyStarted) {
      // A status check or failed session request may have opened a connection.
      this._wda?.releaseProxies();
      return;
    }

    if (this.wda.jwproxy) {
      try {
        await this.proxyCommand(`/session/${this.sessionId}`, 'DELETE');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log.debug(`Unable to DELETE session on WDA: '${message}'. Continuing shutdown.`);
      }
    }

    // A DELETE timeout can trigger nested teardown, so read the current WDA again.
    if ((!this.wda.webDriverAgentUrl && this.opts.useNewWDA) || this.wda.canSkipXcodebuild) {
      await this.wda.quit();
    } else {
      // Keep the cached WDA running. The next session creates its own proxies.
      this.wda.releaseProxies();
    }
  } finally {
    await cleanup(this);
  }
}
