import { isAddress } from "@solana/kit";
import type { PolicyJson } from "@/lib/types";
import { HttpError } from "./http";

/** Validate + normalise an untrusted policy object from the browser (mirrors the program's own limits). */
export function validatePolicy(input: unknown): PolicyJson {
  if (!input || typeof input !== "object") throw new HttpError(400, "policy is required");
  const p = input as Record<string, unknown>;

  const approvers = Array.isArray(p.approvers) ? (p.approvers as unknown[]) : [];
  if (approvers.length < 1 || approvers.length > 5) throw new HttpError(400, "Choose 1 to 5 approvers");
  if (!approvers.every((a) => typeof a === "string" && isAddress(a))) throw new HttpError(400, "Approvers must be valid Solana addresses");
  if (new Set(approvers).size !== approvers.length) throw new HttpError(400, "Approvers must be unique");

  const threshold = Number(p.threshold);
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > approvers.length) {
    throw new HttpError(400, "Threshold must be between 1 and the number of approvers");
  }
  const autoPayLimitMinor = Number(p.autoPayLimitMinor);
  if (!Number.isSafeInteger(autoPayLimitMinor) || autoPayLimitMinor < 0) throw new HttpError(400, "Auto-pay limit must be a non-negative amount");

  const cats = Array.isArray(p.categories) ? (p.categories as Record<string, unknown>[]) : [];
  if (cats.length < 1 || cats.length > 12) throw new HttpError(400, "Add 1 to 12 spending categories");
  const ids = new Set<number>();
  const categories = cats.map((c, i) => {
    const id = c.id === undefined ? i : Number(c.id);
    const name = String(c.name ?? "").trim();
    const capMinor = Number(c.capMinor);
    const periodSecs = Number(c.periodSecs ?? 0);
    if (!Number.isInteger(id) || id < 0 || id > 255 || ids.has(id)) throw new HttpError(400, "Category ids must be unique numbers 0-255");
    ids.add(id);
    if (!name || new TextEncoder().encode(name).length > 24) throw new HttpError(400, "Category names must be 1-24 characters");
    if (!Number.isSafeInteger(capMinor) || capMinor < 0) throw new HttpError(400, `Category "${name}" needs a non-negative cap`);
    if (!Number.isSafeInteger(periodSecs) || periodSecs < 0) throw new HttpError(400, `Category "${name}" has an invalid period`);
    return { id, name, capMinor, periodSecs };
  });

  const blocked = Array.isArray(p.blockedKeywords) ? (p.blockedKeywords as unknown[]).map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 30) : [];
  const dateWindowDays = p.dateWindowDays === undefined ? 60 : Number(p.dateWindowDays);
  if (!Number.isInteger(dateWindowDays) || dateWindowDays < 1 || dateWindowDays > 365) throw new HttpError(400, "Date window must be 1-365 days");

  return {
    approvers: approvers as string[],
    threshold,
    autoPayLimitMinor,
    categories,
    blockedKeywords: blocked,
    dateWindowDays,
    ...(typeof p.homeCurrency === "string" && /^[A-Z]{3}$/.test(p.homeCurrency) ? { homeCurrency: p.homeCurrency } : {}),
    paused: false,
  };
}
