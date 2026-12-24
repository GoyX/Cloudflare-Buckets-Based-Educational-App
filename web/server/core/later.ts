/** The host decides how "a little later" works: a timer on Node, an alarm on Workers. It only ever brings the next round of housekeeping forward. */
let call: (ms: number) => void = () => {};
export const onSoon = (fn: typeof call) => { call = fn; };
export const soon = (ms: number) => call(ms);
