import type { NextFunction, Request, Response } from "express";

/**
 * Some responses let the browser reuse them briefly. Without this it would reuse
 * one account's data after switching to another. Vercel replaces this header for
 * the web app, so keep the Vary value in business-app/vercel.json in step.
 */
export function varyByAccount(_req: Request, res: Response, next: NextFunction): void {
  res.vary("Authorization, X-Superadmin-Tenant-Id");
  next();
}
