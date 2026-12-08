import type { Request } from 'express';

export interface RequestMeta {
  ip: string;
  userAgent: string;
  deviceId: string | null;
}

const DEVICE_ID = /^[A-Za-z0-9_-]{16,128}$/;

// Pulls out the client IP, user agent and the optional X-Device-Id we use to recognise trusted devices.
export function requestMeta(req: Request): RequestMeta {
  const deviceId = req.header('x-device-id');
  return {
    ip: req.ip ?? 'unknown',
    userAgent: (req.header('user-agent') ?? 'unknown').slice(0, 512),
    deviceId: deviceId && DEVICE_ID.test(deviceId) ? deviceId : null,
  };
}
