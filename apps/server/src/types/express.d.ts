import type { TokenKind } from '../generated/prisma/client.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the `authenticate` middleware once the caller's identity is verified. */
      auth?: {
        userId: string;
        method: 'session' | 'bearer';
        tokenKind?: TokenKind;
      };
    }
  }
}

export {};
