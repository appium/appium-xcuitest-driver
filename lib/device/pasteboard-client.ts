import type {PasteboardService} from 'appium-ios-remotexpc';
import {errors} from 'appium/driver.js';

import type {RemoteXPCFacade} from './remote-xpc/index.js';

/**
 * Pasteboard service on real hardware.
 *
 * Requires **iOS/tvOS 17+** and a RemoteXPC tunnel.
 */
export class PasteboardClient {
  constructor(
    private readonly udid: string,
    private readonly remoteXPCFacade: RemoteXPCFacade,
  ) {}

  /**
   * Sets the device pasteboard content.
   *
   * @param content - The content as a base64-encoded string, for every content type
   * (for `plaintext` and `url` the decoded bytes are read as UTF-8)
   * @param contentType - `url` or `image`; any other value (or none) is handled as `plaintext`.
   * The match is case-sensitive.
   * @throws {errors.InvalidArgumentError} If `content` is not a string or is not valid
   * base64. This check runs before the pasteboard service starts.
   */
  async setPasteboard(content: string, contentType?: string): Promise<void> {
    // Decode first, so malformed content never reaches the pasteboard
    const data = decodeBase64(content);
    await this.withPasteboardService(async (pasteboardService) => {
      switch (contentType) {
        case 'image':
          await pasteboardService.setImage(data);
          break;
        case 'url':
          await pasteboardService.setUrl(data.toString('utf8'));
          break;
        default:
          await pasteboardService.setText(data.toString('utf8'));
          break;
      }
    });
  }

  /**
   * Gets the device pasteboard content.
   *
   * @param contentType - `url` or `image`; any other value (or none) is handled as `plaintext`.
   * The match is case-sensitive.
   * @returns The content as a base64-encoded string, for every content type
   * (`plaintext` and `url` are encoded from UTF-8), or `undefined` if the pasteboard
   * holds no content of that type
   */
  async getPasteboard(contentType?: string): Promise<string | undefined> {
    return await this.withPasteboardService(async (pasteboardService) => {
      switch (contentType) {
        case 'url': {
          const url = await pasteboardService.getUrl();
          return url === undefined ? undefined : toBase64(url.toString());
        }
        case 'image': {
          const image = await pasteboardService.getImage();
          return image === undefined ? undefined : image.toString('base64');
        }
        default: {
          const text = await pasteboardService.getText();
          return text === undefined ? undefined : toBase64(text);
        }
      }
    });
  }

  private async withPasteboardService<T>(operation: (pasteboardService: PasteboardService) => Promise<T>): Promise<T> {
    const pasteboardService = await this.remoteXPCFacade.requireTunnelService('Pasteboard', (Services) =>
      Services.startPasteboardService(this.udid),
    );
    try {
      return await operation(pasteboardService);
    } finally {
      await pasteboardService.close();
    }
  }
}

// `mobile: setClipboard` / `mobile: getClipboard` take and return base64 for every
// content type (as the WDA endpoints do), while the pasteboard service works with plain strings.
// A flat character class plus a length check: a repeated group here overflows
// the regexp stack on multi-MB payloads (e.g. large images)
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeBase64(content: unknown): Buffer {
  // Check the type first: `String([])` would give `''` and silently clear the pasteboard
  if (typeof content !== 'string') {
    throw new errors.InvalidArgumentError('The pasteboard content must be a base64-encoded string');
  }
  // `Buffer.from` silently drops what it cannot decode (`'A'` gives an empty buffer),
  // so reject such content as WDA does. Like WDA, skip characters outside the
  // base64 alphabet (e.g. line breaks) first
  const normalized = content.replace(/[^A-Za-z0-9+/=]/g, '');
  if (normalized.length % 4 !== 0 || !BASE64_PATTERN.test(normalized)) {
    throw new errors.InvalidArgumentError('Cannot decode the pasteboard content from base64');
  }
  return Buffer.from(normalized, 'base64');
}

function toBase64(content: string): string {
  return Buffer.from(content, 'utf8').toString('base64');
}
