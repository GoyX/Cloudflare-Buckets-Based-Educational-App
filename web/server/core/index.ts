/**
 * Everything the pages and endpoints may ask for, by name. On Node these functions run in the same process;
 * on Workers they run in one Durable Object next to the database. So: plain values in, plain values out.
 */
import * as account from "./account";
import * as courses from "./courses";
import { fileAccess } from "./files";
import { log } from "./log";
import * as notify from "./notify";
import * as preferences from "./preferences";
import { Refusal, must } from "./session";
import { searchIndex, searchMiss } from "./search";
import { pulse } from "./shell";
import * as support from "./support";
import { playable } from "./video";

export const core = {
  home: courses.home, courses: courses.courses, course: courses.course, payment: courses.payment, requestActivation: courses.requestActivation, watchList: courses.watchList, lecture: courses.lecture, watchReport: courses.watchReport, importProgress: courses.importProgress, profile: courses.profile,
  signup: account.signup, signupState: account.signupState, verify: account.verify, verifyAgain: account.verifyAgain, login: account.login, loginCode: account.loginCode, logout: account.logout, signedIn: account.signedIn, forgot: account.forgot, reset: account.reset, resetCheck: account.resetCheck, changePassword: account.changePassword, setLanguage: account.setLanguage,
  notifications: notify.list, openNotification: notify.open, readAll: notify.readAll, subscribe: notify.subscribe, unsubscribe: notify.unsubscribe, preferences: preferences.preferences, savePreferences: preferences.savePreferences,
  mustBeSignedIn: async (ctx: Parameters<typeof must>[0]) => { await must(ctx); return true; },
  supportPage: support.supportPage, report: support.report, playable, fileAccess, pulse, searchIndex, searchMiss,
};
export type Core = typeof core;
export type Name = keyof Core;
export type Answer<T> = { value: T } | { refused: Refusal["reason"] } | { failed: true };

export const run = async (name: string, args: unknown[]): Promise<Answer<unknown>> => {
  const fn = Object.hasOwn(core, name) ? (core[name as Name] as (...a: unknown[]) => Promise<unknown>) : null;
  if (!fn) return { failed: true };
  try {
    return { value: await fn(...args) };
  } catch (error) {
    if (error instanceof Refusal) return { refused: error.reason };
    // Never "signed out" or "not found" when the truth is that the question could not be answered.
    log.error("core.failed", { call: name, err: error });
    return { failed: true };
  }
};
