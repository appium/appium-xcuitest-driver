import {isUtf8} from 'node:buffer';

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
   * (for `plaintext` and `url` the decoded bytes must be valid UTF-8)
   * @param contentType - `plaintext` (the default), `url` or `image`, in any letter case
   * @throws {errors.InvalidArgumentError} If `contentType` is not supported, or `content`
   * is not a string, is not valid base64 or (for `plaintext` and `url`) does not decode
   * to valid UTF-8. These checks run before the pasteboard service starts.
   */
  async setPasteboard(content: string, contentType?: string): Promise<void> {
    // Validate everything first, so bad input never reaches the pasteboard
    const type = toContentType(contentType);
    const data = decodeBase64(content);
    if (type !== 'image' && !isUtf8(data)) {
      throw new errors.InvalidArgumentError(`The decoded ${type} pasteboard content is not valid UTF-8`);
    }
    await this.withPasteboardService(async (pasteboardService) => {
      switch (type) {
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
   * @param contentType - `plaintext` (the default), `url` or `image`, in any letter case
   * @returns The content as a base64-encoded string, for every content type
   * (`plaintext` and `url` are encoded from UTF-8), or `undefined` if the pasteboard
   * holds no content of that type
   * @throws {errors.InvalidArgumentError} If `contentType` is not supported. This check
   * runs before the pasteboard service starts.
   */
  async getPasteboard(contentType?: string): Promise<string | undefined> {
    const type = toContentType(contentType);
    return await this.withPasteboardService(async (pasteboardService) => {
      switch (type) {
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

const CONTENT_TYPES = ['plaintext', 'url', 'image'] as const;
type ContentType = (typeof CONTENT_TYPES)[number];

// Like WDA: the type is matched in any letter case, and an unknown type is an error
// rather than a silent fallback to `plaintext`
function toContentType(contentType: unknown): ContentType {
  if (contentType === undefined || contentType === null) {
    return 'plaintext';
  }
  const type = typeof contentType === 'string' ? contentType.toLowerCase() : undefined;
  if (!CONTENT_TYPES.includes(type as ContentType)) {
    throw new errors.InvalidArgumentError(
      `Unsupported pasteboard content type '${String(contentType)}'. ` +
        `Only ${CONTENT_TYPES.map((t) => `'${t}'`).join(', ')} are supported`,
    );
  }
  return type as ContentType;
}

function decodeBase64(content: unknown): Buffer {
  // Check the type first: `String([])` would give `''` and silently clear the pasteboard
  if (typeof content !== 'string') {
    throw new errors.InvalidArgumentError('The pasteboard content must be a base64-encoded string');
  }
  // `Buffer.from` silently drops what it cannot decode (`'A'` gives an empty buffer),
  // so reject such content. Like WDA, skip characters outside the base64 alphabet
  // (e.g. line breaks) first. This is stricter than WDA, which also accepts
  // misplaced padding such as `'=AAA'` or `'AB=C'`
  const normalized = content.replace(/[^A-Za-z0-9+/=]/g, '');
  if (normalized.length % 4 !== 0 || !BASE64_PATTERN.test(normalized)) {
    throw new errors.InvalidArgumentError('Cannot decode the pasteboard content from base64');
  }
  return Buffer.from(normalized, 'base64');
}

function toBase64(content: string): string {
  return Buffer.from(content, 'utf8').toString('base64');
}
