import type { Request } from 'express';

export interface RequestMeta {
  ip: string;
  userAgent: string;
  deviceId: string | null;
}

const DEVICE_ID = /^[A-Za-z0-9_-]{16,128}$/;

/** Extracts the client ip, user agent and optional X-Device-Id used for device trust. */
export function requestMeta(req: Request): RequestMeta {
  const deviceId = req.header('x-device-id');
  return {
    ip: req.ip ?? 'unknown',
    userAgent: (req.header('user-agent') ?? 'unknown').slice(0, 512),
    deviceId: deviceId && DEVICE_ID.test(deviceId) ? deviceId : null,
  };
}
