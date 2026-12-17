/** An error carrying the HTTP status a caller should answer with (used by the Paystack client). */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}
