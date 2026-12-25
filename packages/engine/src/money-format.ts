import { engineRegion } from "./uiLanguage";
export const formatMoney = (centsValue: number, currency = "EUR", locale = engineRegion()) => new Intl.NumberFormat(locale, { style: "currency", currency }).format(centsValue / 100);
