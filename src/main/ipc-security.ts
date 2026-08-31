import { app, ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { isTrustedRendererUrl } from './security-policy';

type TrustedIpcHandler = (event: IpcMainInvokeEvent, ...args: any[]) => any;

function rendererOriginForLog(value: string): string {
  try {
    const parsed = new URL(value);
    return parsed.host ? `${parsed.protocol}//${parsed.host}` : parsed.protocol;
  } catch {
    return 'invalid-url';
  }
}

export function assertTrustedIpcSender(event: IpcMainInvokeEvent): void {
  const senderFrame = event.senderFrame;
  const mainFrame = event.sender.mainFrame;
  const trusted = Boolean(senderFrame)
    && senderFrame === mainFrame
    && isTrustedRendererUrl(senderFrame.url, {
      isPackaged: app.isPackaged,
      devServerUrl: process.env.VITE_DEV_SERVER_URL,
  });
  if (!trusted) {
    const senderOrigin = senderFrame?.url ? rendererOriginForLog(senderFrame.url) : 'unknown';
    console.warn(`[Security] rejected IPC from untrusted renderer origin: ${senderOrigin}`);
    throw new Error('IPC 请求来源不受信任');
  }
}

export function registerTrustedIpcHandler(channel: string, handler: TrustedIpcHandler): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedIpcSender(event);
    return handler(event, ...args);
  });
}

export const trustedIpcMain = Object.freeze({ handle: registerTrustedIpcHandler });
