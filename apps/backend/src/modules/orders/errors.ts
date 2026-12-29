/** An error the caller can act on. The message is safe to send to the client. */
export class DomainError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const invalidInput = (message: string) => new DomainError(message, 400);
export const notFound = (message: string) => new DomainError(message, 404);
export const conflict = (message: string) => new DomainError(message, 409);
