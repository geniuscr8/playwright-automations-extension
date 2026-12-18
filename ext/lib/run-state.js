// Cancellation and progress state shared by the background run loop and the UI.

import { appendLog } from './log.js';

export class CancelError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'CancelError';
  }
}

let cancelRequested = false;

export function resetCancel() {
  cancelRequested = false;
}

export async function requestCancel() {
  cancelRequested = true;
  await appendLog('\u25A0 Cancel requested \u2014 stopping after the current step\u2026');
}

export function isCancelRequested() {
  return cancelRequested;
}

export function throwIfCancelled() {
  if (cancelRequested) throw new CancelError();
}

export async function setProgress(done, total, label = '') {
  await chrome.storage.session.set({ pwProgress: { done, total, label } });
}

export async function clearProgress() {
  await chrome.storage.session.remove('pwProgress');
}
