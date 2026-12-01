export class AppError extends Error {
  public readonly statusCode: number;
  public readonly error: string;
  public readonly reason: string;

  constructor(statusCode: number, error: string, reason: string) {
    super(reason);
    this.statusCode = statusCode;
    this.error = error;
    this.reason = reason;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class DomainError extends AppError {
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    error: string,
    reason: string,
    details?: Record<string, unknown>,
    status = 422,
  ) {
    super(status, error, reason);
    this.status = status;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
