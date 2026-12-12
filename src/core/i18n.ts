import { createInstance } from "i18next";
import en from "../locales/common/en";
import ru from "../locales/common/ru";

export type Language = "ru" | "en";
export interface PersonalToolsResources {
  common: typeof en;
}

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: PersonalToolsResources;
    enableSelector: true;
    strictKeyChecks: true;
  }
}

export function resolveLanguage(appLanguage?: string): Language {
  return appLanguage?.trim().toLowerCase().split(/[-_]/, 1)[0] === "ru" ? "ru" : "en";
}

export const i18n = createInstance();
// Bundled resources make initialization synchronous, including standalone tests.
const ready = i18n.init({
  lng: "ru",
  fallbackLng: "en",
  supportedLngs: ["ru", "en"],
  defaultNS: "common",
  ns: ["common"],
  resources: { en: { common: en }, ru: { common: ru } },
  initAsync: false,
  // User values are rendered via textContent/Obsidian DOM text, never as HTML.
  interpolation: { escapeValue: false },
  saveMissing: false,
});

export function getLanguage(): Language {
  return resolveLanguage(i18n.resolvedLanguage);
}

export async function setLanguage(language: Language): Promise<void> {
  await ready;
  await i18n.changeLanguage(language);
}

export const t = i18n.getFixedT(null, "common");
