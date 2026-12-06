import 'express-serve-static-core';
import type { AuthContext } from '../kernel/auth.js';

declare module 'express-serve-static-core' {
  interface Request {
    id: string;
    auth?: AuthContext;
  }
}
