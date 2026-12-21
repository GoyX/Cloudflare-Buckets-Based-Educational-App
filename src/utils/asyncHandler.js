/** Express 4 does not catch rejected promises; this forwards them to the error handler. */
const asyncHandler = (fn) => (req, res, next) => {
  try {
    Promise.resolve(fn(req, res, next)).catch(next);
  } catch (err) {
    next(err);
  }
};

/** Wrap every function in a controller module. */
const wrapController = (controller) =>
  Object.fromEntries(
    Object.entries(controller).map(([name, fn]) => [
      name,
      typeof fn === "function" ? asyncHandler(fn) : fn,
    ]),
  );

module.exports = { asyncHandler, wrapController };
