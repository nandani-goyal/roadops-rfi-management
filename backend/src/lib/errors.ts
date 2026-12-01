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
