const { pipeline } = require("stream");

/**
 * Sends a stored file (an R2 response) to the viewer, through optional transforms.
 *
 * Use this instead of pipeline(): when the viewer has already left, pipeline() on Node 24+ throws and
 * leaves the source open with nobody listening to it. It then keeps its socket and memory until the
 * connection pool is closed, and fails with an unhandled error that stops the whole server.
 *
 * `onError` is called for real failures only; a viewer leaving is normal. `onDone` always runs once.
 */
const streamToViewer = (source, viewer, onError, { through = [], onDone = () => {} } = {}) => {
  // Stays attached for the life of the source, so an error that arrives late is never unhandled.
  source.on("error", () => {});
  if (viewer.destroyed || viewer.writableEnded) {
    source.destroy();
    return onDone();
  }
  pipeline(source, ...through, viewer, (error) => {
    onDone();
    if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") onError(error);
  });
};

module.exports = { streamToViewer };
