import type { KinshipGraphErrorCode, KinshipGraphErrorDetails } from './model.js';

export class KinshipGraphError extends Error {
  readonly code: KinshipGraphErrorCode;
  readonly details: KinshipGraphErrorDetails;

  constructor(code: KinshipGraphErrorCode, message: string, details: KinshipGraphErrorDetails = {}) {
    super(message);
    this.name = 'KinshipGraphError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}
