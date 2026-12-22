/**
 * The admin "create" forms are normally submitted by the browser. When files are
 * to be attached to what is being created, the page submits them with fetch
 * instead (Accept: application/json) and needs the new ids, so for that request
 * only: a redirect becomes {redirect, ...res.locals.created} and a re-rendered
 * form becomes {error}. The handlers themselves do not change.
 */
module.exports = (req, res, next) => {
  if (req.get("accept") !== "application/json") return next();
  res.render = (_view, locals = {}) => {
    const messages = (locals.errors || []).map((e) => e.msg);
    return res.status(400).json({ error: locals.error || messages.join("، ") || "تعذّر الحفظ" });
  };
  res.redirect = (url) => res.json({ redirect: url, ...res.locals.created });
  return next();
};
