/** Error whose message is safe to show to the end user (`expose`). */
class HttpError extends Error {
  constructor(status, message, { expose = true } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.expose = expose;
  }
}
module.exports = { HttpError };
